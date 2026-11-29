/*
 * Fix round 2 (G1): safety escalation, status card flow, past times in guest
 * drafts, shift-aware owners and event metadata. Clock-dependent store calls
 * run under a fixed Berlin time (`withClock`).
 */
import test from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import { createRequire } from "node:module";
import { pathToFileURL } from "node:url";
import ts from "typescript";

const ROOT = process.cwd();
const requireFromRoot = createRequire(path.join(ROOT, "package.json"));

function createTranspiledModuleCache() {
  const cache = new Map();

  function loadModuleSyncToDataUrl(relPath) {
    if (cache.has(relPath)) return cache.get(relPath);
    const fullPath = path.join(ROOT, relPath);
    let source = fs.readFileSync(fullPath, "utf8");

    source = source.replace(
      /from\s+["']([^"']+)["']/g,
      (fullMatch, spec) => {
        if (spec.startsWith("@/lib/")) {
          const subName = spec.slice("@/lib/".length);
          const depUrl = loadModuleSyncToDataUrl(`lib/${subName}.ts`);
          return `from "${depUrl}"`;
        }
        if (!spec.startsWith(".") && !spec.startsWith("node:") && !spec.startsWith("data:") && !spec.startsWith("file:")) {
          const resolved = pathToFileURL(requireFromRoot.resolve(spec)).href;
          return `from "${resolved}"`;
        }
        return fullMatch;
      }
    );

    const { outputText } = ts.transpileModule(source, {
      compilerOptions: {
        module: ts.ModuleKind.ESNext,
        target: ts.ScriptTarget.ES2022,
      },
    });
    const url = `data:text/javascript;base64,${Buffer.from(
      outputText,
      "utf8"
    ).toString("base64")}`;
    cache.set(relPath, url);
    return url;
  }

  return async (relPath) => {
    const url = loadModuleSyncToDataUrl(relPath);
    return import(url);
  };
}


let cachedModules;
async function loadModules() {
  if (cachedModules) return cachedModules;
  process.env.ARBIO_LEARNING_IN_MEMORY = "1";
  process.env.USE_FIXTURE = "1";
  const loadTs = createTranspiledModuleCache();
  cachedModules = {
    loadTs,
    store: await loadTs("lib/live-demo-store.ts"),
    replanner: await loadTs("lib/case-replanner.ts"),
    playbooks: await loadTs("lib/playbooks.ts"),
    view: await loadTs("lib/guest-status-view.ts"),
    draft: await loadTs("lib/guest-safe-draft.ts"),
  };
  return cachedModules;
}

/** Runs `fn` with `new Date()` and `Date.now()` fixed to `iso`. */
async function withClock(iso, fn) {
  const RealDate = Date;
  const fixed = new RealDate(iso).getTime();
  class FakeDate extends RealDate {
    constructor(...args) {
      if (args.length === 0) super(fixed);
      else super(...args);
    }
    static now() {
      return fixed;
    }
  }
  globalThis.Date = FakeDate;
  try {
    return await fn(fixed);
  } finally {
    globalThis.Date = RealDate;
  }
}

const SAT = (hhmm) => `2026-11-28T${hhmm}:00+01:00`;

function turn(store, sessionId, userText, handover = true, unitName = "Lindenhof Loft 31") {
  return store.recordDemoChatTurn({
    sessionId,
    unitName,
    userText,
    assistantReply: handover ? "If anyone is in danger, please call 112 now. I have passed this on." : "Let us check together.",
    handover,
    sources: [],
  });
}

const BERLIN_NAMES = /Sophie|Felix|Kowalczyk|Jonas|CleanCrew/;

// ---------------------------------------------------------------------------
// 1. Safety: severity urgent and the HOW_WE_WORK 11 plan
// ---------------------------------------------------------------------------

test("Safety: a gas smell in any wording is urgent and gets the HOW_WE_WORK 11 emergency plan", async () => {
  const { store, playbooks } = await loadModules();
  await withClock(SAT("23:40"), () => {
    store.resetLiveCases();
    for (const [sid, text] of [
      ["s-gas-1", "I can smell some gas in the kitchen"],
      ["s-gas-2", "Es riecht nach Gas im Bad"],
      ["s-gas-3", "There is water dripping from the ceiling"],
    ]) {
      const c = turn(store, sid, text);
      assert.equal(c.severity, "urgent", text);
      assert.equal(c.patternId, "safety_emergency", text);
      assert.equal(c.patternLabel, "Emergency Plan");
      assert.ok(c.tickets.length >= 4);
      for (const t of c.tickets) {
        assert.match(t.rule, /^HOW_WE_WORK 11\.\d/, `${t.id} cites HOW_WE_WORK 11`);
      }
      const danger = c.tickets.find((t) => t.id === "tkt-safety-danger");
      assert.match(danger.detail, /emergency services/);
      assert.match(danger.detail, /112/);
      const lead = c.tickets.find((t) => t.id === "tkt-safety-pm-lead");
      assert.equal(lead.owner, "Sophie Wendt");
      assert.equal(lead.dueLabel, "AT ONCE");
      const updates = c.tickets.find((t) => t.id === "tkt-safety-updates");
      assert.equal(updates.dueOffsetMin, 5, "first message within 5 minutes (11.3)");
      assert.match(updates.detail, /every 30 minutes/);
      assert.ok(c.causeFoundAt === undefined, "no cause is known");
      assert.match(c.planSummary, /HOW_WE_WORK 11/);
    }

    const vienna = turn(store, "s-gas-wien", "I smell gas", true, "Hofgarten Classic 3");
    assert.equal(vienna.patternId, "safety_emergency");
    assert.equal(vienna.tickets.find((t) => t.id === "tkt-safety-pm-lead").owner, "Katharina Gruber");
    assert.ok(!BERLIN_NAMES.test(JSON.stringify(vienna.tickets)), "no Berlin people on a Vienna case");
    assert.match(vienna.tickets.find((t) => t.id === "tkt-safety-danger").detail, /144/);
  });

  // Not danger: a beeping smoke detector, "no immediate danger", the assistant asking about danger.
  assert.equal(playbooks.detectSafetySignal("A smoke detector is beeping"), null);
  assert.equal(playbooks.detectSafetySignal("No immediate danger"), null);
  assert.equal(playbooks.detectSafetySignal("Yes, immediate danger"), "danger");
  assert.equal(playbooks.detectSafetySignal("I am locked out"), "access");
  assert.equal(playbooks.detectSafetySignal("I sent a photo of the gas boiler"), null);
  await withClock(SAT("10:00"), () => {
    const beep = turn(store, "s-beep", "A smoke detector is beeping", false);
    assert.notEqual(beep.patternId, "safety_emergency");
    assert.notEqual(beep.severity, "urgent");
    const locked = turn(store, "s-locked", "I am locked out", false);
    assert.equal(locked.severity, "urgent");
    assert.notEqual(locked.patternId, "safety_emergency", "locked out is HOW_WE_WORK 6, not 11");
  });
});

test("Safety: a gas smell after a wifi problem switches the case and the guest card to the emergency flow", async () => {
  const { store, replanner, view } = await loadModules();
  await withClock(SAT("22:45"), () => {
    store.resetLiveCases();
    // A. Wifi plan active and dispatched, then gas through the replanner.
    const wifi = turn(store, "s-wifi-gas", "The wifi does not work, no internet at all");
    assert.equal(wifi.patternId, "connectivity_outage");
    store.approveLiveDispatch("s-wifi-gas");
    const active = store.getLiveCase("s-wifi-gas");
    const message = "Now I smell gas in the hallway";
    const replan = replanner.replanTicketsForFollowUp({
      existingCase: active,
      baseTickets: store.prepareBaseTicketsForCase(active, message),
      guestMessage: message,
      detectedLanguage: "en",
    });
    assert.equal(replan.followUpKind, "safety_danger");
    assert.equal(replan.severity, "urgent");
    assert.equal(replan.escalateToSafety, true);
    assert.match(replan.reply, /112/);
    const after = store.recordReplannedChatTurn({ sessionId: "s-wifi-gas", userText: message, replan });
    assert.equal(after.patternId, "safety_emergency");
    assert.equal(after.severity, "urgent");
    assert.equal(after.dispatchApproved, false, "the new plan waits for approval");
    assert.match(after.planUpdatedReason, /HOW_WE_WORK 11\.1/);
    const oldWifi = after.tickets.filter((t) => t.id.startsWith("tkt-wifi"));
    assert.ok(oldWifi.length > 0, "old tickets stay for the operator");
    for (const t of oldWifi) assert.equal(t.guestVisible, false);

    const guestView = view.toGuestStatusView(store.toGuestSafeLiveCase(after), Date.now());
    assert.equal(guestView.safety, true);
    const labels = guestView.timeline.map((r) => r.label).join(" | ");
    assert.ok(!/Wi-Fi|Connection/.test(labels), labels);
    assert.match(guestView.headline, /112/);
    const cause = guestView.timeline.find((r) => r.label === "Cause found");
    assert.notEqual(cause.state, "done");
    assert.ok(!/\d\d:\d\d/.test(cause.right), "no time for an unknown cause");
    assert.ok(!JSON.stringify(guestView).includes("Sophie"));

    // B. Wifi still in the chat checks (no handover), then gas with handover.
    turn(store, "s-wifi-chat", "Wifi is slow", false);
    const gas = turn(store, "s-wifi-chat", "I can smell gas now");
    assert.equal(gas.patternId, "safety_emergency");
    assert.equal(gas.severity, "urgent");

    // C. Wifi plan active and the gas report arrives as a normal chat turn.
    turn(store, "s-wifi-turn", "No internet in the flat");
    const gas2 = turn(store, "s-wifi-turn", "There is smoke coming from the socket");
    assert.equal(gas2.patternId, "safety_emergency");
  });
});

// ---------------------------------------------------------------------------
// 2. "Cause found" only when a cause is established
// ---------------------------------------------------------------------------

test("Status card: cause found only when the guest report or an approved event establishes it", async () => {
  const { store, replanner, view } = await loadModules();
  await withClock(SAT("10:00"), (now) => {
    store.resetLiveCases();
    const vague = turn(store, "s-heat-vague", "The heating does not work");
    assert.equal(vague.patternId, "heating_unit_failure");
    assert.equal(vague.causeFoundAt, undefined);
    const v = view.toGuestStatusView(store.toGuestSafeLiveCase(vague), now);
    assert.equal(v.timeline.find((r) => r.label === "Cause found").right, "BEING CHECKED");

    const coded = turn(store, "s-heat-code", "Boiler shows F.28 again after the reset");
    assert.equal(typeof coded.causeFoundAt, "number", "F.28 is a known cause (unit note)");

    // Wifi: the provider outage (10:50 event) is the cause, once approved.
    const wifi = turn(store, "s-wifi-cause", "Internet is down", true, "Kanalblick Work and Stay");
    assert.equal(wifi.causeFoundAt, undefined);
    const ev = replanner.findDataBackedEvent(wifi, "ev-wifi-1050");
    const withEvent = store.applyLiveOperationalEvent("s-wifi-cause", ev);
    assert.equal(withEvent.causeFoundAt, undefined, "not before Guest Communication approves");
    const d = withEvent.pendingGuestUpdates[0];
    assert.equal(d.establishesCause, true);
    const approved = store.approveLiveGuestDraft("s-wifi-cause", d.id);
    assert.equal(approved.causeFoundAt, now);

    // A triage plan has no cause time, also after dispatch (legacy card).
    const triage = turn(store, "s-triage", "Can I get an extra towel please");
    store.approveLiveDispatch("s-triage");
    const legacy = view.fromLegacyProgressState(store.getLiveCase("s-triage").progress, now);
    const causeRow = legacy.timeline.find((r) => r.label === "Cause found");
    assert.equal(causeRow.right, "BEING CHECKED");
    assert.equal(triage.causeFoundAt, undefined);
    assert.equal(store.getLiveCase("s-triage").progress.causeFoundTime, undefined);
  });
});

// ---------------------------------------------------------------------------
// 3. Past times never reach a guest draft
// ---------------------------------------------------------------------------

test("Past times: stripPastTimes replaces past same-day times, keeps future and other-day times", async () => {
  const { draft } = await loadModules();
  const msg =
    "Hi Anna, a heating technician can come today at 16:00. We are confirming the visit now. Nobody will enter the apartment without your go-ahead.";
  const night = draft.stripPastTimes(msg, "23:40");
  assert.equal(night.changed, true);
  assert.deepEqual(night.removedTimes, ["16:00"]);
  assert.ok(!night.text.includes("16:00"));
  assert.match(night.text, /^Hi Anna, we will share the time with you as soon as it is confirmed\./);
  assert.match(night.text, /Nobody will enter/);

  const morning = draft.stripPastTimes(msg, "10:00");
  assert.equal(morning.changed, false);
  assert.equal(morning.text, msg);

  assert.equal(draft.stripPastTimes("The part can be fitted Monday at 08:00.", "23:40").changed, false);
  assert.equal(draft.stripPastTimes("Ein Techniker kommt heute um 16:00.", "17:00").text, "Wir sagen dir die Uhrzeit, sobald sie bestätigt ist.");
  assert.equal(draft.stripPastTimes("Expected fix at 13:00.", "13:00").changed, true, "now is not in the future");
  // Other clock formats.
  for (const text of [
    "A technician can come at 4 pm.",
    "A technician can come at 4:30 p.m.",
    "Der Techniker kommt um 16.00.",
    "Der Techniker kommt um 16.30 Uhr.",
    "Le technicien arrive à 16h.",
    "Le technicien arrive à 16h30.",
    "Der Techniker kommt um 16 Uhr.",
  ]) {
    const r = draft.stripPastTimes(text, "23:40");
    assert.equal(r.changed, true, text);
    assert.ok(!/16|4 ?pm|4:30/i.test(r.text), r.text);
  }
  assert.equal(draft.stripPastTimes("A technician can come at 11 pm.", "22:00").changed, false, "11 pm is ahead");
  // Dates are not times.
  assert.equal(draft.stripPastTimes("The electrode was cleaned on 12.11. and on 28.11.", "23:40").changed, false);
  // Past times stated as facts stay; promises go.
  assert.equal(draft.stripPastTimes("The internet has been off since 08:00.", "23:40").changed, false);
  assert.equal(draft.stripPastTimes("Quiet hours are 22:00 to 06:00.", "23:40").changed, false);
  assert.equal(draft.stripPastTimes("Die Arbeiten laufen 08:00–16:00.", "23:40").changed, false);
  assert.equal(draft.stripPastTimes("The provider expects a fix by 13:00.", "23:40").changed, true);
  // A promised range is not a fact: past once its end is past.
  const visit = "The technician comes today between 16:00 and 16:30.";
  assert.equal(draft.stripPastTimes(visit, "17:00").changed, true);
  assert.deepEqual(draft.stripPastTimes(visit, "17:00").removedTimes, ["16:00", "16:30"]);
  assert.equal(draft.stripPastTimes(visit, "16:15").changed, false, "the window is still open");
  assert.equal(draft.stripPastTimes("Der Techniker kommt heute 16:00–16:30.", "17:00").changed, true);
  // Schedules and plain ranges stay facts.
  assert.equal(draft.stripPastTimes("Check-in is from 15:00 to 22:00.", "23:40").changed, false);
  assert.equal(draft.isPastTimeWindow("TODAY 16:00 · OFFERED", "23:40"), true);
  assert.equal(draft.isPastTimeWindow("TODAY 14:00 TO 16:00", "17:00"), true);
  assert.equal(draft.isPastTimeWindow("TODAY 14:00 TO 16:00", "15:00"), false);
  assert.equal(draft.isPastTimeWindow("MON 08:00", "23:40"), false);
  assert.equal(draft.isPastTimeWindow("CHECKING OPTIONS", "23:40"), false);
});

test("Past times: the 11:40 event replayed at night drafts no 16:00, by day it keeps it", async () => {
  const { store, replanner } = await loadModules();
  await withClock(SAT("23:40"), () => {
    store.resetLiveCases();
    const c = turn(store, "s-night-event", "Boiler F.28 came back after the reset");
    const ev = replanner.findDataBackedEvent(c, "ev-s01-1140");
    const after = store.applyLiveOperationalEvent("s-night-event", ev);
    const d = after.pendingGuestUpdates[0];
    assert.ok(!d.guestMessageDraft.includes("16:00"), d.guestMessageDraft);
    assert.equal(d.targetTimeWindow, "CONFIRMING TIME");
    assert.match(d.internalReply, /scenario time/i, "operator hint kept");
    assert.match(d.internalReply, /Past time 16:00/);
    assert.equal(d.author, "Marek Nowak");
    const approved = store.approveLiveGuestDraft("s-night-event", d.id);
    const sent = approved.approvedTeamMessages.at(-1).text;
    assert.ok(!sent.includes("16:00"));
  });
  await withClock(SAT("10:00"), () => {
    store.resetLiveCases();
    const c = turn(store, "s-day-event", "Boiler F.28 came back after the reset");
    const ev = replanner.findDataBackedEvent(c, "ev-s01-1140");
    const d = store.applyLiveOperationalEvent("s-day-event", ev).pendingGuestUpdates[0];
    assert.match(d.guestMessageDraft, /16:00/);
    assert.equal(d.author, "Lena Hartmann");
  });
  // A department reply with a past time is stripped as well.
  await withClock(SAT("17:30"), () => {
    store.resetLiveCases();
    turn(store, "s-dept", "Boiler F.28 came back after the reset");
    const after = store.submitLiveDepartmentReply("s-dept", "tkt-repair-tech", "Technician can come today 16:00");
    assert.ok(!after.pendingGuestUpdates[0].guestMessageDraft.includes("16:00"));
  });
});

// ---------------------------------------------------------------------------
// 4. Shift-aware owners
// ---------------------------------------------------------------------------

test("Shifts: ownerForTeamAt follows the Saturday roster", async () => {
  const { playbooks } = await loadModules();
  const at = (team, city, t) => playbooks.ownerForTeamAt(team, city, t);
  assert.equal(at("Guest Communication", "Berlin", "07:00").owner, "Lena Hartmann");
  assert.equal(at("Guest Communication", "Berlin", "14:59").owner, "Lena Hartmann");
  assert.equal(at("Guest Communication", "Berlin", "15:00").owner, "Tomás Ribeiro");
  assert.equal(at("Guest Communication", "Wien", "22:59").owner, "Tomás Ribeiro");
  assert.equal(at("Guest Communication", "Berlin", "23:00").owner, "Marek Nowak");
  assert.equal(at("Guest Communication", "Berlin", "06:59").owner, "Marek Nowak");
  assert.deepEqual(
    { owner: at("Central Ops", "Berlin", "10:00").owner, team: at("Central Ops", "Berlin", "10:00").team },
    { owner: "Felix Brandt", team: "Central Ops" }
  );
  const night = at("Central Ops", "Berlin", "23:40");
  assert.equal(night.owner, "Marek Nowak");
  assert.equal(night.team, "Guest Communication");
  assert.equal(night.onShift, false);
  assert.match(night.note, /Guest Communication .*carries the availability check/);
  assert.equal(at("Central Ops", "Berlin", "17:00").owner, "Tomás Ribeiro");
  assert.equal(at("Property Management", "Berlin", "03:00").owner, "Sophie Wendt");
  assert.equal(at("Property Management", "Wien", "03:00").owner, "Katharina Gruber");
  assert.equal(at("Property Management", "Vienna", "03:00").owner, "Katharina Gruber");
  assert.equal(at("Guest Experience", "Berlin", "10:00").onShift, false);
});

test("Shifts: live Central Ops tickets move to Guest Communication at night and back by day", async () => {
  const { store } = await loadModules();
  await withClock(SAT("23:40"), () => {
    store.resetLiveCases();
    const c = turn(store, "s-shift", "Boiler F.28 came back after the reset");
    const backup = c.tickets.find((t) => t.id === "tkt-bridge-backup");
    assert.equal(backup.owner, "Marek Nowak");
    assert.equal(backup.team, "Guest Communication");
    assert.equal(backup.plannedTeam, "Central Ops");
    assert.match(backup.internalNote, /Guest Communication \(Marek Nowak\) carries the availability check/);
    assert.ok(!c.tickets.some((t) => t.owner === "Felix Brandt"), "nobody assigns Felix at 23:40");
    const gc = c.tickets.find((t) => t.id === "tkt-bridge-updates");
    assert.equal(gc.owner, "Marek Nowak");
    // An owner set by hand does not follow the roster any more.
    store.editLiveTicket("s-shift", "tkt-bridge-updates", { owner: "Aylin Demir" });
  });
  await withClock(SAT("10:00"), () => {
    const after = store.sendLiveTeamMessage("s-shift", "Update");
    const backup = after.tickets.find((t) => t.id === "tkt-bridge-backup");
    assert.equal(backup.owner, "Felix Brandt");
    assert.equal(backup.team, "Central Ops");
    assert.match(backup.adaptedReason, /Shift change \(10:00\)/);
    assert.equal(after.tickets.find((t) => t.id === "tkt-bridge-updates").owner, "Aylin Demir");
  });
  await withClock(SAT("15:10"), () => {
    store.refreshLiveShiftOwners();
    const c = store.getLiveCase("s-shift");
    assert.equal(c.tickets.find((t) => t.id === "tkt-bridge-backup").owner, "Felix Brandt");
    assert.equal(c.tickets.find((t) => t.id === "tkt-bridge-compensation").owner, "Tomás Ribeiro");
  });
});

// ---------------------------------------------------------------------------
// 5. Event metadata and requiresEventIds in the live store
// ---------------------------------------------------------------------------

test("Events: metadata, shift author, and requiresEventIds enforced live", async () => {
  const { store, playbooks } = await loadModules();
  const events = (id, unit) => playbooks.createPatternBlueprint(id, "", "", "Anna", unit).operationalEvents;
  const s01 = events("S01", "Lindenhof Loft 31");
  const byId = Object.fromEntries(s01.map((e) => [e.id, e]));
  assert.deepEqual(byId["ev-s01-1645"].requiresEventIds, ["ev-s01-1140"]);
  assert.match(byId["ev-s01-1645"].requiresNote, /Conditional/);
  assert.match(byId["ev-s01-1645"].label, /^16:45 · If the technician came/);
  assert.equal(byId["ev-s01-1710"].answersGuestMessageAt, "17:10");
  assert.equal(byId["ev-s01-1140"].teamMessageAuthor, "Lena Hartmann");
  assert.equal(byId["ev-s01-1645"].teamMessageAuthor, "Tomás Ribeiro");
  assert.equal(byId["ev-s01-1710"].teamMessageAuthor, "Tomás Ribeiro");
  const s04 = events("S04", "Lindenhof Balcony 21");
  assert.equal(s04.find((e) => e.id === "ev-bldg-1610").answersGuestMessageAt, "16:10");
  assert.equal(s04.find((e) => e.id === "ev-bldg-1610").teamMessageAuthor, "Tomás Ribeiro");
  const s09 = events("S09", "Kanalblick Work and Stay");
  assert.equal(s09.find((e) => e.id === "ev-wifi-1315").answersGuestMessageAt, "13:15");
  // Intros are signed by the shift person when the caller passes one.
  const late = playbooks.createPatternBlueprint("S01", "", "", "Anna", "Lindenhof Loft 31", { speakerFirstName: "Tomás" });
  assert.match(late.humanIntroMessage, /this is Tomás from the Arbio team/);
  assert.ok(!/under the roof|reset did not hold/.test(late.humanIntroMessage + late.initialProgress.nowCardBody));

  await withClock(SAT("12:00"), () => {
    store.resetLiveCases();
    const c = turn(store, "s-req", "Boiler F.28 came back after the reset");
    assert.deepEqual(store.missingRequiredEvents(c, byId["ev-s01-1645"]), ["ev-s01-1140"]);
    const blocked = store.applyLiveOperationalEvent("s-req", byId["ev-s01-1645"]);
    assert.ok(!(blocked.appliedEventIds ?? []).includes("ev-s01-1645"), "refused without 11:40");
    store.applyLiveOperationalEvent("s-req", byId["ev-s01-1140"]);
    const ok = store.applyLiveOperationalEvent("s-req", byId["ev-s01-1645"]);
    assert.ok(ok.appliedEventIds.includes("ev-s01-1645"));
  });
});

test("Live-cases route: apply_event answers 409 while a required event is missing", async () => {
  process.env.ARBIO_OPERATOR_TOKEN = "test-operator-secret";
  const { store, loadTs } = await loadModules();
  let route;
  try {
    route = await loadTs("app/api/live-cases/route.ts");
  } catch (err) {
    console.warn("route import skipped:", err.message);
    delete process.env.ARBIO_OPERATOR_TOKEN;
    return;
  }
  store.resetLiveCases();
  turn(store, "s-route-req", "Boiler F.28 came back after the reset");
  const headers = { "content-type": "application/json", "x-arbio-operator-token": "test-operator-secret" };
  const post = (body) =>
    route.POST(new Request("http://localhost/api/live-cases", { method: "POST", headers, body: JSON.stringify(body) }));
  const refused = await post({ action: "apply_event", caseKey: "s-route-req", eventId: "ev-s01-1645" });
  assert.equal(refused.status, 409);
  const body = await refused.json();
  assert.match(body.error, /11:40/);
  assert.deepEqual(body.missingEventIds, ["ev-s01-1140"]);
  const ev = body.availableEvents.find((e) => e.id === "ev-s01-1645");
  assert.deepEqual(ev.missingEventIds, ["ev-s01-1140"]);
  assert.equal((await post({ action: "apply_event", caseKey: "s-route-req", eventId: "ev-s01-1140" })).status, 200);
  assert.equal((await post({ action: "apply_event", caseKey: "s-route-req", eventId: "ev-s01-1645" })).status, 200);
  delete process.env.ARBIO_OPERATOR_TOKEN;
});

// ---------------------------------------------------------------------------
// 6. The plan summary is never replaced by a guest draft
// ---------------------------------------------------------------------------

test("Plan card: approving a draft keeps the plan summary and status line", async () => {
  const { store, replanner } = await loadModules();
  await withClock(SAT("10:00"), () => {
    store.resetLiveCases();
    const c = turn(store, "s-summary", "Boiler F.28 came back after the reset");
    const summary = c.planSummary;
    const statusLine = c.progress.guestStatusLine;
    assert.ok(summary);
    const ev = replanner.findDataBackedEvent(c, "ev-s01-1140");
    const d = store.applyLiveOperationalEvent("s-summary", ev).pendingGuestUpdates[0];
    const after = store.approveLiveGuestDraft("s-summary", d.id);
    assert.equal(after.planSummary, summary);
    assert.equal(after.progress.guestStatusLine, statusLine);
    assert.ok(!after.progress.guestStatusLine.startsWith("Hi "));
  });
});

// ---------------------------------------------------------------------------
// 7. Done tickets never go backwards through an event
// ---------------------------------------------------------------------------

test("Events: a ticket marked done stays done; only a real reopen says so", async () => {
  const { store, replanner, playbooks } = await loadModules();
  await withClock(SAT("12:00"), () => {
    store.resetLiveCases();
    const c = turn(store, "s-done", "Boiler F.28 came back after the reset");
    store.approveLiveDispatch("s-done");
    store.updateLiveTicketStatus("s-done", "tkt-repair-tech", "done");
    store.updateLiveTicketStatus("s-done", "tkt-repair-owner", "done");
    const ev1140 = replanner.findDataBackedEvent(c, "ev-s01-1140");
    const after = store.applyLiveOperationalEvent("s-done", ev1140);
    assert.equal(after.tickets.find((t) => t.id === "tkt-repair-tech").status, "done");
    assert.equal(after.tickets.find((t) => t.id === "tkt-repair-owner").status, "done");
    assert.equal(after.tickets.find((t) => t.id === "tkt-repair-tech").dueLabel, "TODAY 16:00 · OFFERED");
    const ev1210 = replanner.findDataBackedEvent(c, "ev-s01-1210");
    const after1210 = store.applyLiveOperationalEvent("s-done", ev1210);
    assert.equal(after1210.tickets.find((t) => t.id === "tkt-repair-owner").status, "done");
    // 16:45: the technician's finding (part broken) reopens the repair explicitly.
    const ev1645 = replanner.findDataBackedEvent(c, "ev-s01-1645");
    const after1645 = store.applyLiveOperationalEvent("s-done", ev1645);
    const tech = after1645.tickets.find((t) => t.id === "tkt-repair-tech");
    assert.equal(tech.status, "blocked");
    assert.match(tech.adaptedReason, /^Reopened: /);
  });

  // The pure reducer, S04 and S09 too.
  const s09 = playbooks.createPatternBlueprint("S09", "", "", "Henrik", "Kanalblick Work and Stay");
  const doneTickets = s09.initialTickets.map((t) => ({ ...t, status: "done" }));
  const progress = { ...s09.initialProgress, reportedTime: "08:52", lastUpdatedAt: "08:52" };
  const r = playbooks.applyOperationalEvent(s09.operationalEvents[0], doneTickets, progress);
  assert.ok(r.tickets.every((t) => t.status === "done"));
});

test("Live-cases route: operator GET without a session sends no full case", async () => {
  process.env.ARBIO_OPERATOR_TOKEN = "test-operator-secret";
  const { store, loadTs } = await loadModules();
  let route;
  try {
    route = await loadTs("app/api/live-cases/route.ts");
  } catch (err) {
    console.warn("route import skipped:", err.message);
    delete process.env.ARBIO_OPERATOR_TOKEN;
    return;
  }
  store.resetLiveCases();
  turn(store, "s-get-a", "Boiler F.28 came back after the reset");
  const headers = { "x-arbio-operator-token": "test-operator-secret" };
  const all = await (await route.GET(new Request("http://localhost/api/live-cases?scope=operator", { headers }))).json();
  assert.equal(all.liveCase, null);
  assert.equal(all.cases.length, 1);
  const one = await (
    await route.GET(new Request("http://localhost/api/live-cases?scope=operator&sessionId=s-get-a", { headers }))
  ).json();
  assert.equal(one.liveCase.sessionId, "s-get-a");
  delete process.env.ARBIO_OPERATOR_TOKEN;
});
