import test from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import ts from "typescript";

const ROOT = process.cwd();

/**
 * Transpiles a lib module and, recursively, its "@/lib/..." imports (for
 * example lib/playbooks.ts -> lib/keyword-match.ts) into data: URLs.
 * Type-only imports are erased by the transpiler.
 */
const moduleUrlCache = new Map();
function tsModuleUrl(relativePath) {
  if (moduleUrlCache.has(relativePath)) return moduleUrlCache.get(relativePath);
  let source = fs.readFileSync(path.join(ROOT, relativePath), "utf8");
  source = source.replace(/from\s+["']@\/lib\/([^"']+)["']/g, (_m, sub) => {
    return `from "${tsModuleUrl(`lib/${sub}.ts`)}"`;
  });
  const { outputText } = ts.transpileModule(source, {
    compilerOptions: { module: ts.ModuleKind.ESNext, target: ts.ScriptTarget.ES2022 },
  });
  const url = `data:text/javascript;base64,${Buffer.from(outputText, "utf8").toString("base64")}`;
  moduleUrlCache.set(relativePath, url);
  return url;
}

async function loadTsModule(relativePath) {
  return import(tsModuleUrl(relativePath));
}

function readJson(name) {
  return JSON.parse(fs.readFileSync(path.join(ROOT, "data", name), "utf8"));
}

const TICKET = {
  id: "tkt-test",
  track: "repair",
  team: "Property Management",
  owner: "Sophie Wendt",
  title: "Test",
  detail: "Test",
  status: "in_progress",
  dueLabel: "AT ONCE",
  rule: "HOW_WE_WORK 7.2",
  guestMilestoneEffect: "Heating technician visit being arranged",
};

const { formatGuestSafeDraft, extractPairedTime } = await loadTsModule(
  "lib/guest-safe-draft.ts"
);
const draftFor = (reply, ticket = TICKET) =>
  formatGuestSafeDraft("Property Management", reply, ticket);

test("Guest draft: two times or two days never pair a day with the wrong time", () => {
  const r = draftFor("Kowalczyk can come today 16:00 with surcharge or Monday 08:00");
  assert.doesNotMatch(r.draft, /16:00|08:00|Monday|today/i);
  assert.match(r.draft, /share the time as soon as it is confirmed/);
  assert.equal(r.targetTimeWindow, "CONFIRMING TIME");

  const r2 = draftFor("Technician booked for tomorrow, job 31360996 opened 12:10");
  assert.doesNotMatch(r2.draft, /12:10|tomorrow|visit is confirmed/i);
  assert.equal(extractPairedTime("Technician booked for tomorrow, job 31360996 opened 12:10"), undefined);
});

test("Guest draft: one adjacent day and time is used, offered vs confirmed", () => {
  const offered = draftFor("Kowalczyk can come today 16:00");
  assert.match(offered.draft, /offered a visit today at 16:00/);
  assert.equal(offered.targetTimeWindow, "TODAY 16:00 · OFFERED");

  const booked = draftFor("Technician confirmed for 16:00 today");
  assert.match(booked.draft, /confirmed today at 16:00/);
  assert.equal(booked.targetTimeWindow, "TODAY 16:00");
});

test("Guest draft: negations never become a fix or a visit", () => {
  for (const reply of [
    "Not fixed yet, boiler still shows F.28",
    "The heating will not be fixed before Monday",
    "Technician visit cancelled, he is not coming at 16:00",
    "Techniker kommt heute nicht",
    "Kowalczyk sent a fixed price quote",
    "Is it fixed? Please verify with guest",
    "Only partly fixed, bedroom radiator still cold",
    "Temporarily fixed, may fail again",
    "Technician declined the slot today 16:00",
    "Guest declined the visit today at 16:00",
    "Technician visit today 16:00 is off",
    "Technician was here today 16:00, could do nothing",
    "Technician confirmed today 16:00 pending Jonas ok",
    "Sophie brought the heater, it is broken",
  ]) {
    const r = draftFor(reply);
    assert.equal(r.targetStep, 2, reply);
    assert.doesNotMatch(r.draft, /\bfixed\b|16:00|offered|visit is confirmed/i, reply);
  }
  const fixed = draftFor("Boiler works again, fixed");
  assert.equal(fixed.targetStep, 3);
  // Whole words only: "office" / "offer" must not count as "off".
  assert.match(draftFor("Technician from the office offered today 16:00").draft, /offered a visit today at 16:00/);
  assert.match(draftFor("Sophie brought the heater").draft, /has been brought/);
});

test("Guest draft: no reply text passes through (codes, passwords, names, money)", () => {
  const leaks = [
    ["Door code 4471# for the guest", /4471/],
    ["Key box 2580 in the bike room", /2580/],
    ["Use Neukoelln2020 on Kanalblick-12", /Neukoelln2020|Kanalblick/],
    ["Offer 20 % off the stay", /20/],
    ["Lechner wants a call first", /Lechner/],
    ["Weiß is out until Monday", /Weiß|Monday/],
    ["No flat free tonight. Balcony 21 from 29.11.", /Balcony|29\.11|free/],
    ["Invoice 150 euros, 4.380,00 EUR offer", /150|4\.380|eur/i],
    ["Owner approved 300 EUR", /300|owner|approved/i],
  ];
  for (const [reply, forbidden] of leaks) {
    const r = draftFor(reply);
    assert.doesNotMatch(r.draft, forbidden, reply);
  }
});

test("Guest draft: second heater and spare part keep only what is safe", () => {
  const heater = draftFor("Second heater delivered");
  assert.doesNotMatch(heater.draft, /second|heater/i);

  const part = draftFor("Part arrives Monday");
  assert.match(part.draft, /expected on Monday/);
  assert.doesNotMatch(part.draft, /17:30|free|apartment ready|move/i);
  assert.equal(part.targetTimeWindow, "PART MON");
});

test("Guest draft: internal-only tickets always get the neutral line", () => {
  const r = draftFor("Technician confirmed for 16:00 today", { ...TICKET, internalOnly: true });
  assert.doesNotMatch(r.draft, /16:00/);
});

test("Playbooks: mirrored directory matches data/ (units, cities, people, situations)", async () => {
  const pb = await loadTsModule("lib/playbooks.ts");
  const dir = pb.PLAYBOOK_DIRECTORY;
  const units = readJson("units.json");
  const people = readJson("people.json");
  const situations = readJson("situations.json");

  const cityByPrefix = { "7001": "Berlin", "7002": "Wien" };
  const unitsByName = new Map(units.map((u) => [u.profile.name, u]));
  for (const [name, city] of Object.entries(dir.unitCity)) {
    const unit = unitsByName.get(name);
    assert.ok(unit, `unit ${name} exists`);
    assert.equal(cityByPrefix[unit.pmsId.split(".")[0]], city, `city of ${name}`);
  }

  const peopleByName = new Map(people.map((p) => [p.name, p]));
  for (const [city, staff] of Object.entries(dir.localStaff)) {
    for (const name of [staff.pmOnCall, staff.technician, staff.cleaningPartner]) {
      const person = peopleByName.get(name);
      assert.ok(person, `${name} exists in people.json`);
      assert.equal(person.attributes.city, city, `${name} works in ${city}`);
    }
  }
  for (const name of [dir.central.guestCommunication, dir.central.centralOps, dir.central.guestExperience]) {
    assert.ok(peopleByName.get(name), `${name} exists in people.json`);
  }
  assert.match(peopleByName.get("Sophie Wendt").attributes.availability, /On call Sat 28\.11/);
  assert.match(peopleByName.get("Felix Brandt").attributes.availability, /Sat 09:00 to 17:00/);
  assert.match(peopleByName.get("Lena Hartmann").attributes.availability, /07:00 to 15:00/);

  const unitNameById = new Map(units.map((u) => [u.resourceId, u.profile.name]));
  for (const s of situations) {
    const known = dir.knownSituations[s.id];
    assert.ok(known, `${s.id} is mapped`);
    assert.equal(known.unitName, unitNameById.get(s.refs.unitResourceIds[0]), `${s.id} unit`);
    assert.equal(known.city, dir.unitCity[known.unitName], `${s.id} city`);
  }
});

test("Playbooks: Vienna cases get no Berlin people, S10/S12 are not heating plans", async () => {
  const pb = await loadTsModule("lib/playbooks.ts");
  const situations = readJson("situations.json");
  const berlinOnly = ["Sophie Wendt", "Haustechnik Kowalczyk", "CleanCrew Berlin", "Jonas Albrecht"];
  for (const s of situations) {
    const bp = pb.createPatternBlueprint(s.id, s.title, s.whatIsGoingOn, "Guest", "Unit");
    if (pb.PLAYBOOK_DIRECTORY.knownSituations[s.id].city === "Wien") {
      const owners = bp.initialTickets.map((t) => t.owner);
      for (const name of berlinOnly) assert.ok(!owners.includes(name), `${s.id} owner ${name}`);
    }
  }
  assert.equal(pb.detectPatternForCase("S10", "", ""), "general_triage");
  assert.equal(pb.detectPatternForCase("S12", "", ""), "general_triage");
  assert.equal(pb.detectPatternForCase("LIVE", "", "police came because of noise"), "general_triage");
  const all = JSON.stringify(
    situations.map((s) => pb.createPatternBlueprint(s.id, s.title, s.whatIsGoingOn, "G", "U"))
  );
  for (const invented of ["second portable", "2nd heater", "17:30", "16:00–16:30", "no extra cost", "partial refund"]) {
    assert.ok(!all.includes(invented), `no "${invented}" in playbooks`);
  }
});

test("Guest-safe free text: reviewer probes are all blocked (codes, names, times, promises)", async () => {
  const gs = await loadTsModule("lib/guest-safe-draft.ts");
  // scratchpad/revM1/probe.mjs
  const blocked = [
    "The door code is 1937", "Code 4 4 7 1 #", "4-4-7-1#", "Wifi password Dachboden-3376",
    "Dachboden-3376", "Key box 2580", "1937", "Use 4471# at the gate", "Sophie is coming",
    "Frau Weiß approved", "A technician comes at 16:00", "Technician today 16:00 to 16:30",
    "We hold a flat for you from 17.30", "Replacement flat ready at 5:30 pm", "You get 20 % back",
    "You get twenty percent back", "We will move you to a hotel", "Lena will call you",
    "Call 030 1234567", "second electric heater on the way", "another heater is coming",
    "Marek brings a heater", "free night for you", "Tomás is on his way", "heater no. 2 arrives",
    "Balcony 21 is ready for you", "Refund approved", "We pay you back", "kowalczyk",
    "K o w a l c z y k", "Neukoelln2020", "Kastanie-2203", "extra portable heater for the bedroom",
    // Follow-up probes from the guest-safety review
    "Heute 17 Uhr", "at half past five", "noon", "S o p h i e is coming", "Electro Blitz",
    "We reserved a flat for you", "Ersatzwohnung steht bereit", "The apartment is ready for you",
    "L e n a will call", "Deine Wohnung steht für dich bereit",
  ];
  for (const text of blocked) {
    assert.equal(gs.isGuestSafeFreeText(text), false, `must be blocked: ${text}`);
  }
  for (const ok of [
    "Local colleague checking warmth options",
    "Heating technician visit being arranged",
    "Another place to stay checked in parallel",
    "Updates at least every 30 minutes",
    "Keep windows closed",
    "Repair visit being arranged",
    "Your message is with the right team",
    "Backup connection checked",
    "Live updates on your status card",
    "A team member will answer soon",
  ]) {
    assert.equal(gs.isGuestSafeFreeText(ok), true, `should pass: ${ok}`);
  }
  assert.equal(gs.isConfirmedWindowLabel("Today 16:00"), true);
  assert.equal(gs.isConfirmedWindowLabel("Today 16:00 to 16:30"), false);
});

test("Guest-safe free text: every guest-visible playbook milestone passes; names mirror people.json", async () => {
  const gs = await loadTsModule("lib/guest-safe-draft.ts");
  const pb = await loadTsModule("lib/playbooks.ts");
  const situations = readJson("situations.json");
  const people = readJson("people.json");
  const ids = [...situations.map((s) => s.id), "LIVE"];
  for (const id of ids) {
    const s = situations.find((x) => x.id === id);
    const bp = pb.createPatternBlueprint(id, s?.title ?? "washing machine broken", s?.whatIsGoingOn ?? "washing machine broken", "Guest", "Lindenhof Loft 31");
    for (const t of bp.initialTickets.filter((x) => pb.isGuestVisibleTicket(x))) {
      assert.equal(gs.isGuestSafeFreeText(t.guestMilestoneEffect), true, `${id} ${t.id}: ${t.guestMilestoneEffect}`);
    }
  }
  const named = people.filter((p) => ["Employee", "Technician", "Cleaner", "Owner"].includes(p.type) || /CleanCrew|Sauber/.test(p.name));
  for (const p of named) {
    assert.ok(gs.STAFF_AND_PARTNER_NAMES.includes(p.name), `${p.name} is in the guard list`);
  }
});
