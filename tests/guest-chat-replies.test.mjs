import test from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import ts from "typescript";

const ROOT = process.cwd();

async function loadTsModule(relativePath) {
  const source = fs.readFileSync(path.join(ROOT, relativePath), "utf8");
  const { outputText } = ts.transpileModule(source, {
    compilerOptions: { module: ts.ModuleKind.ESNext, target: ts.ScriptTarget.ES2022 },
  });
  return import(`data:text/javascript;base64,${Buffer.from(outputText, "utf8").toString("base64")}`);
}

function readData(file) {
  return JSON.parse(fs.readFileSync(path.join(ROOT, "data", file), "utf8"));
}

function loft31() {
  return readData("units.json").find((u) => u.resourceId === "unt-a80ad179fd0b");
}

function equipmentContext(unit = loft31()) {
  return {
    unitName: unit.profile.name,
    equipment: unit.equipmentAndAmenities ?? [],
    routerLocation: unit.profile.wifiDetails.routerLocation,
  };
}

const HANDOVER_EN = "I have passed this on to my colleagues, they will get back to you shortly.";
const HANDOVER_DE =
  "Ich habe das an meine Kolleginnen und Kollegen weitergegeben, sie melden sich in Kürze.";

test("Equipment: answers only from the unit's equipmentAndAmenities, never guesses", async () => {
  const w = await loadTsModule("lib/demo-wizards.ts");
  const ctx = equipmentContext();

  // Loft 31 lists no hair dryer (only Studio 11 does): no guess, handover.
  const hair = w.answerEquipmentQuestion("Is there a hairdryer in the apartment?", "en", ctx);
  assert.ok(hair);
  assert.equal(hair.handover, true);
  assert.match(hair.reply, /^I cannot confirm whether your apartment has a hair dryer\./);
  assert.ok(hair.reply.endsWith(HANDOVER_EN));
  assert.ok(!/house manual|gate|quiet hours|key box/i.test(hair.reply));

  const hairDe = w.answerEquipmentQuestion("Gibt es einen Föhn in der Wohnung?", "de", ctx);
  assert.ok(hairDe.reply.includes("einen Föhn"));
  assert.ok(hairDe.reply.endsWith(HANDOVER_DE));

  // Listed and working: yes, with the data location, no handover.
  const heater = w.answerEquipmentQuestion("Do you have a space heater?", "en", ctx);
  assert.equal(heater.handover, false);
  assert.equal(heater.reply, "Yes, your apartment has an electric heater. It is in the cupboard in the hallway.");
  assert.deepEqual(heater.sources, ["Lindenhof Loft 31 unit data: equipmentAndAmenities"]);
  const heaterDe = w.answerEquipmentQuestion("Wo ist der Heizlüfter?", "de", ctx);
  assert.equal(heaterDe.reply, "Ja, in deiner Wohnung gibt es einen Heizlüfter. Du findest ihn im Schrank im Flur.");

  // On request: available on request + handover (HOW_WE_WORK 5.1).
  const cot = w.answerEquipmentQuestion("Is there a travel cot?", "en", ctx);
  assert.equal(cot.handover, true);
  assert.ok(cot.reply.startsWith("A travel cot is available on request."));

  // Router location comes from wifiDetails.
  const router = w.answerEquipmentQuestion("Where is the router?", "en", ctx);
  assert.equal(router.reply, "Yes, your apartment has a router. It is in the gallery, on the floor next to the stairs.");

  // Out of order (Kanalblick Loft washing machine): not available + handover.
  const kanal = readData("units.json").find((u) => u.profile.name === "Kanalblick Loft");
  const washer = w.answerEquipmentQuestion("Is there a washing machine?", "en", equipmentContext(kanal));
  assert.equal(washer.handover, true);
  assert.ok(washer.reply.startsWith("The washing machine is not available at the moment."));

  // "A second / extra heater": never a plain yes, one listed item + handover.
  for (const q of ["Is there a second electric heater?", "Is there an extra heater?", "Do you have another space heater?"]) {
    const r = w.answerEquipmentQuestion(q, "en", ctx);
    assert.equal(r.handover, true, q);
    assert.ok(!/^Yes/.test(r.reply), r.reply);
    assert.ok(r.reply.startsWith("There is one electric heater in your apartment, in the cupboard in the hallway."), r.reply);
  }
  const moreDe = w.answerEquipmentQuestion("Gibt es noch einen Heizlüfter?", "de", ctx);
  assert.equal(moreDe.handover, true);
  assert.ok(!/^Ja/.test(moreDe.reply), moreDe.reply);
  assert.ok(moreDe.reply.endsWith(HANDOVER_DE));

  // Credentials never get an equipment answer: the wifi path keeps the
  // "no passwords in this chat" handover (HOW_WE_WORK 8.1).
  for (const q of ["What is the router password?", "Where is the router? and its password", "Wie ist das Router-Passwort?", "What is the router PIN?"]) {
    assert.equal(w.answerEquipmentQuestion(q, "en", ctx), null, q);
  }
  // Wifi "code" questions are not door-code questions either.
  for (const q of ["What is the wifi code?", "WLAN code bitte", "What's the internet code?"]) {
    assert.equal(w.isAccessCodeRequestOnly(q), false, q);
  }

  // Where is the smoke detector: an equipment answer; beeping stays a problem report.
  const smoke = w.answerEquipmentQuestion("Where is the smoke detector?", "en", ctx);
  assert.equal(smoke.handover, false);
  assert.ok(smoke.reply.includes("in the hallway and the gallery"));
  assert.equal(w.answerEquipmentQuestion("Why is the smoke alarm going off?", "en", ctx), null);

  // Problem reports and unrelated messages are not equipment questions.
  assert.equal(w.answerEquipmentQuestion("The smoke detector is beeping", "en", ctx), null);
  assert.equal(w.answerEquipmentQuestion("The heater is broken, is there a fix?", "en", ctx), null);
  assert.equal(w.answerEquipmentQuestion("Is there parking?", "en", ctx), null);
});

test("Knowledge fallback: stopwords never match, no truncated excerpts, only whole lines", async () => {
  const km = await loadTsModule("lib/keyword-match.ts");
  const manual = readData("knowledge.json").find((e) => e.latestRevision.title === "Lindenhof house manual");
  const entries = [{ title: manual.latestRevision.title, body: manual.latestRevision.bodyMarkdown }];

  assert.deepEqual(km.meaningfulWords("Is there a hairdryer in the apartment?"), ["hairdryer"]);
  assert.equal(km.bestQuotableLine("Is there a hairdryer in the apartment?", entries), null);
  assert.equal(km.bestQuotableLine("Is there anything in the building?", entries), null);

  const gate = km.bestQuotableLine("Where is the gate?", entries);
  assert.ok(gate);
  assert.equal(gate.title, "Lindenhof house manual");
  assert.ok(gate.text.startsWith("Gate: big wooden gate next to the bakery."));
  assert.ok(!gate.text.includes("**"));
  assert.ok(!gate.text.includes("Lindenhof house manual"), "Title must not be repeated in the reply");
  // The reply is made of whole sentences of one line of the entry; the
  // sentence about the personal code is cut out.
  const gateLine = manual.latestRevision.bodyMarkdown
    .split("\n")
    .map((l) => l.replace(/\*\*/g, "").trim())
    .find((l) => l.startsWith("Gate:"));
  for (const sentence of gate.text.split(/(?<=\.)\s+/)) assert.ok(gateLine.includes(sentence), sentence);
  assert.ok(!/code/i.test(gate.text), gate.text);

  // Reviewer probe: the bike room line must not say where the backup key boxes are.
  const bike = km.bestQuotableLine("Can I use the bike room?", entries);
  assert.ok(bike);
  assert.equal(bike.text, "Bike room: courtyard, left side. Unlocked during the day.");
  for (const q of ["Where are the backup key boxes?", "Where is the key box?", "Wo ist die Schlüsselbox?", "What is the code for the gate?"]) {
    assert.equal(km.bestQuotableLine(q, entries), null, q);
  }
  // No quotable line of any guest-scoped entry mentions keys, codes or passwords.
  for (const entry of readData("knowledge.json")) {
    const e = [{ title: entry.latestRevision.title, body: entry.latestRevision.bodyMarkdown }];
    for (const q of ["Where is the gate?", "Can I use the bike room?", "Where are the bins?", "Where is the luggage storage?"]) {
      const r = km.bestQuotableLine(q, e);
      if (r) assert.ok(!km.ACCESS_SENSITIVE_RE.test(r.text.toLowerCase()), r.text);
    }
  }

  const route = fs.readFileSync(path.join(ROOT, "app/api/demo/chat/route.ts"), "utf8");
  assert.ok(!/\.slice\(0, 360\)/.test(route), "No truncated knowledge excerpt in the guest fallback");
  assert.ok(!/Here is the relevant information from our entry/.test(route));
});

test("Access codes: a plain code question gets the neutral intro, a lock-out keeps the apology", async () => {
  const w = await loadTsModule("lib/demo-wizards.ts");
  for (const q of ["What is the door code?", "Can you send me the key box code", "Wie lautet der Türcode?"]) {
    assert.equal(w.isAccessCodeRequestOnly(q), true, q);
    assert.equal(w.matchWizardForMessage(q), null, `${q} must not open the lock-out wizard`);
  }
  for (const q of [
    "I am locked out, what is the door code?",
    "The door code does not work",
    "We are standing outside, what is the gate code?",
    "What is the wifi code?",
  ]) {
    assert.equal(w.isAccessCodeRequestOnly(q), false, q);
  }
  assert.equal(w.matchWizardForMessage("I am locked out, what is the door code?").wizard.wizardId, "smart_lock_access");

  const en = w.accessCodeRequestReply("en");
  assert.equal(en.handover, true);
  assert.ok(en.reply.startsWith("For your safety, I cannot share codes in this chat. My colleagues will help you with access."));
  assert.ok(!/sorry you cannot get in/i.test(en.reply));
  assert.ok(en.reply.endsWith(HANDOVER_EN));
  assert.ok(w.accessCodeRequestReply("de").reply.endsWith(HANDOVER_DE));
});

test("Acknowledgements: thanks after a handover never trigger a new handover", async () => {
  const km = await loadTsModule("lib/keyword-match.ts");
  for (const t of ["Thank you, we are waiting", "ok thanks", "Thanks a lot for your help.", "Danke, wir warten", "Alles klar, vielen Dank", "perfect"]) {
    assert.equal(km.isAcknowledgementOnly(t), true, t);
  }
  for (const t of [
    "Thanks, but it is still cold",
    "we are still waiting",
    "Thank you, how long will it take?",
    "good morning",
    "Danke, die Heizung ist wieder aus",
  ]) {
    assert.equal(km.isAcknowledgementOnly(t), false, t);
  }

  const route = fs.readFileSync(path.join(ROOT, "app/api/demo/chat/route.ts"), "utf8");
  const direct = route.slice(route.indexOf("function directGuestReply("), route.indexOf("const DANGER_SIGNAL_RE ="));
  assert.match(direct, /isAcknowledgementOnly\(message\)/);
  assert.match(direct, /handover: false/);
  // The direct replies run before the replanner, so "thank you" is not re-planned.
  assert.ok(route.indexOf("directGuestReply(\n") < route.indexOf("shouldReplanExistingCase(existingCase"));
});

test("Wizards: free text never restarts the open wizard; step counts follow the real path", async () => {
  const w = await loadTsModule("lib/demo-wizards.ts");

  const open = w.matchWizardForMessage("wifi not working", "en");
  const history = [
    { role: "user", text: "wifi not working" },
    { role: "assistant", text: open.introReply },
  ];
  const ctx = w.findWizardInHistory(history);
  assert.equal(ctx.activeWizardId, "wifi_internet");
  // The follow-up matches the same wizard: the route answers instead of restarting.
  assert.equal(w.wizardIdForMessage("The router lights are all off", "en"), "wifi_internet");
  const reply = w.wizardFreeTextReply("wifi_internet", "en");
  assert.equal(reply.handover, true);
  assert.ok(!reply.reply.includes(open.introReply));
  assert.ok(reply.reply.endsWith(HANDOVER_EN));
  assert.ok(w.wizardFreeTextReply("building_emergency", "de").reply.includes("112"));

  // Without a wizard in the history nothing is active.
  assert.deepEqual(w.findWizardInHistory([{ role: "assistant", text: "Hello. How can we help you today?" }]), {
    activeWizardId: null,
    recentWizardId: null,
  });
  assert.equal(w.looksLikeQuestion("What time is check-out?"), true);
  assert.equal(w.looksLikeQuestion("The router lights are all off"), false);
  assert.equal(w.looksLikeProblemReport("Where is the gate? We cannot get in"), true);
  assert.equal(w.looksLikeProblemReport("Where is the gate?"), false);

  const route = fs.readFileSync(path.join(ROOT, "app/api/demo/chat/route.ts"), "utf8");
  const step3 = route.slice(route.indexOf("// 3a. Free text while a wizard is open"), route.indexOf("if (wizardMatch) {"));
  assert.match(step3, /findWizardInHistory\(messages\)/);
  assert.match(step3, /wizardFreeTextReply\(/);
  assert.match(step3, /recordWithSafety\(/);

  // Step counts: unknown totals carry no denominator, known totals are exact.
  assert.equal(open.wizard.stepLabel, "STEP 1");
  assert.equal(open.wizard.totalStepsExact, false);
  const creds = w.advanceWizard({ wizardId: "wifi_internet", stepId: "wifi_issue", optionId: "need_credentials", answers: {}, language: "en" });
  assert.equal(creds.wizard, null, "credentials end after one step");
  const router = w.advanceWizard({ wizardId: "wifi_internet", stepId: "wifi_issue", optionId: "no_internet", answers: {}, language: "en" });
  assert.equal(router.wizard.stepLabel, "STEP 2");
  const urgency = w.advanceWizard({ wizardId: "wifi_internet", stepId: "router_restarted", optionId: "yes_still_down", answers: router.wizard.answers, language: "en" });
  assert.equal(urgency.wizard.stepLabel, "STEP 3/3");
  const lock = w.matchWizardForMessage("I am locked out", "en");
  assert.equal(lock.wizard.stepLabel, "STEP 1/2");
  assert.equal(w.matchWizardForMessage("heating broken", "en").wizard.stepLabel, "STEP 1");
  const reset = w.advanceWizard({ wizardId: "heating_boiler", stepId: "display_state", optionId: "f28_f29", answers: {}, language: "en" });
  assert.equal(reset.wizard.stepLabel, "STEP 2/2");

  // The static `next` map matches what advanceWizard really does, so the
  // counts never drift from the flow, and no reply points at a control the
  // guest may have skipped.
  for (const trigger of ["smoke detector", "heating", "locked out", "wifi", "parking"]) {
    for (const lang of ["en", "de"]) {
      const queue = [w.matchWizardForMessage(trigger, lang).wizard];
      while (queue.length) {
        const step = queue.shift();
        let longest = 0;
        for (const option of step.options) {
          const r = w.advanceWizard({ wizardId: step.wizardId, stepId: step.stepId, optionId: option.id, answers: step.answers, language: lang });
          assert.ok(!/confirm the next step|nächsten Schritt|Please select|bitte wähle|One quick question/i.test(r.reply), r.reply);
          if (r.wizard) {
            assert.equal(r.wizard.stepIndex, step.stepIndex + 1);
            longest = Math.max(longest, r.wizard.totalSteps);
            queue.push(r.wizard);
          } else {
            longest = Math.max(longest, step.stepIndex + 1);
          }
        }
        assert.equal(step.totalSteps, longest, `${step.wizardId}/${step.stepId}`);
      }
    }
  }
});

test("Source labels: guests get short labels, internal sources stay hidden, API keeps exact citations", async () => {
  const w = await loadTsModule("lib/demo-wizards.ts");
  assert.deepEqual(
    w.toGuestSourceLabels([
      "Lindenhof Loft 31 unit data: wifiDetails",
      "Lindenhof house rules: fireSafetyInstructions (Emergency)",
      "Lindenhof Loft 31 check-in step: Backup key",
      "Lindenhof check-in step: Courtyard gate",
      "Lindenhof access info: parking",
      "Gastherme Vaillant ecoTEC: reset and error codes",
      "Lindenhof house manual",
      "HOW_WE_WORK 6.1",
      "HOW_WE_WORK 8 (What often goes wrong)",
      "LEARNED: something",
      "What the automatic replies answer",
    ]),
    ["Apartment info", "House rules", "Check-in guide", "Arrival info", "Heating guide", "House manual"]
  );
  for (const title of readData("knowledge.json").map((e) => e.latestRevision.title)) {
    const label = w.guestSourceLabel(title);
    if (title === "What the automatic replies answer") {
      assert.equal(label, null);
      continue;
    }
    assert.ok(label && label.split(/\s+/).length <= 3, `${title} -> ${label}`);
    assert.ok(!/[A-Z]{2,}|:/.test(label), label);
  }

  const route = fs.readFileSync(path.join(ROOT, "app/api/demo/chat/route.ts"), "utf8");
  const responses = route.split("NextResponse.json({").slice(1).filter((chunk) => /\n\s+reply: /.test(chunk.slice(0, 400)));
  assert.ok(responses.length >= 7);
  for (const chunk of responses) {
    const body = chunk.slice(0, chunk.indexOf("});"));
    assert.match(body, /guestSources: toGuestSourceLabels\(/);
    assert.match(body, /\.\.\.safetyField\(/);
    assert.match(body, /\n\s+sources: \w+\.sources,/);
  }
});

test("Danger signals: 112 first and safety flag, also for 'I can smell some gas' (route, no model)", async (t) => {
  const jitiPath = path.join(ROOT, "node_modules", "jiti");
  if (!fs.existsSync(jitiPath)) {
    t.skip("jiti not installed");
    return;
  }
  const { createRequire } = await import("node:module");
  const require = createRequire(import.meta.url);
  const { createJiti } = require(jitiPath);
  const jiti = createJiti(import.meta.url, { alias: { "@": ROOT } });
  const previous = process.env.USE_FIXTURE;
  process.env.USE_FIXTURE = "1";
  try {
    const route = await jiti.import(path.join(ROOT, "app/api/demo/chat/route.ts"));
    const { randomUUID } = await import("node:crypto");
    const post = async (message) => {
      const res = await route.POST(
        new Request("http://localhost/api/demo/chat", {
          method: "POST",
          headers: { "content-type": "application/json" },
          body: JSON.stringify({ sessionId: `s-${randomUUID()}`, messages: [], message }),
        })
      );
      return res.json();
    };

    for (const message of ["I can smell some gas", "There is water dripping from the ceiling"]) {
      const data = await post(message);
      assert.ok(data.reply.startsWith("If anyone is in danger, please call 112 now."), `${message}: ${data.reply}`);
      assert.equal(data.safety, true, message);
      assert.equal(data.handover, true, message);
    }
    const de = await post("Ich rieche Gas in der Küche");
    assert.ok(de.reply.startsWith("Wenn jemand in Gefahr ist, ruf bitte sofort die 112 an."), de.reply);
    assert.equal(de.safety, true);

    // Not danger: the smoke detector keeps its wizard, a lock-out gets no 112 line.
    const beep = await post("The smoke detector is beeping");
    assert.equal(beep.wizard?.wizardId, "building_emergency");
    const locked = await post("I am locked out");
    assert.ok(!locked.reply.includes("112"), locked.reply);
    assert.notEqual(locked.safety, true);
    // Verified guest: router/wifi password and door code are returned directly as custom credential items.
    for (const message of ["What is the router password?", "Where is the router? and its password", "What is the wifi code?"]) {
      const data = await post(message);
      assert.equal(data.handover, false, message);
      assert.ok(Array.isArray(data.credentials) && data.credentials.length >= 1, `${message}: expected credentials`);
      assert.equal(data.credentials[0].kind, "wifi", message);
      assert.equal(data.credentials[0].value, "Dachboden-3376", message);
      assert.equal(data.credentials[0].subtitle, "Lindenhof-31", message);
    }
    const doorCode = await post("What is my door code?");
    assert.equal(doorCode.handover, false);
    assert.ok(Array.isArray(doorCode.credentials) && doorCode.credentials.length >= 1);
    assert.equal(doorCode.credentials[0].kind, "lock");
    assert.equal(doorCode.credentials[0].value, "446749");
    // Smoke detector location: equipment answer, no safety flag; real smoke still 112.
    const where = await post("Where is the smoke detector?");
    assert.notEqual(where.safety, true);
    assert.equal(where.wizard, null);
    assert.ok(where.reply.includes("smoke detector"));
    const smoke = await post("There is smoke and the smoke detector is beeping");
    assert.equal(smoke.safety, true);
    assert.ok(smoke.reply.includes("112"), smoke.reply);
    const bike = await post("Can I use the bike room?");
    assert.ok(!/key/i.test(bike.reply), bike.reply);

    const hair = await post("Is there a hairdryer in the apartment?");
    assert.notEqual(hair.safety, true);
    assert.deepEqual(hair.guestSources, []);
  } finally {
    if (previous === undefined) delete process.env.USE_FIXTURE;
    else process.env.USE_FIXTURE = previous;
  }
});
