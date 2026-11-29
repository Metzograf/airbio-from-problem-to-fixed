/*
 * Shared closure rule (lib/case-closure.ts), "needs attention" checks
 * (lib/case-attention.ts), data cross-checks (lib/data-signals.ts), the
 * split of a code question from another concern (lib/demo-wizards.ts) and
 * the recorded interpretations in fixtures/.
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

const cache = new Map();
function moduleUrl(relPath) {
  if (cache.has(relPath)) return cache.get(relPath);
  let source = fs.readFileSync(path.join(ROOT, relPath), "utf8");
  source = source.replace(/from\s+["']([^"']+)["']/g, (full, spec) => {
    if (spec.startsWith("@/lib/")) return `from "${moduleUrl(`lib/${spec.slice(6)}.ts`)}"`;
    if (!spec.startsWith(".") && !spec.startsWith("node:") && !spec.startsWith("data:") && !spec.startsWith("file:")) {
      return `from "${pathToFileURL(requireFromRoot.resolve(spec)).href}"`;
    }
    return full;
  });
  const { outputText } = ts.transpileModule(source, {
    compilerOptions: { module: ts.ModuleKind.ESNext, target: ts.ScriptTarget.ES2022 },
  });
  const url = `data:text/javascript;base64,${Buffer.from(outputText, "utf8").toString("base64")}`;
  cache.set(relPath, url);
  return url;
}
const load = (relPath) => import(moduleUrl(relPath));

process.env.ARBIO_LEARNING_IN_MEMORY = "1";
process.env.USE_FIXTURE = "1";

const closure = await load("lib/case-closure.ts");
const attention = await load("lib/case-attention.ts");
const signals = await load("lib/data-signals.ts");
const wizards = await load("lib/demo-wizards.ts");

function ticket(over) {
  return {
    id: "t",
    track: "repair",
    team: "Property Management",
    owner: "Sophie Wendt",
    title: "Heating technician",
    detail: "",
    status: "in_progress",
    dueLabel: "AT ONCE",
    rule: "HOW_WE_WORK 7.2",
    guestMilestoneEffect: "",
    ...over,
  };
}

const SAT = (hhmm) => Date.parse(`2026-11-28T${hhmm}:00+01:00`);
const fmt = (ms) =>
  new Intl.DateTimeFormat("en-GB", { timeZone: "Europe/Berlin", hour: "2-digit", minute: "2-digit", hour12: false }).format(ms);

// ---------------------------------------------------------------------------
// Closure
// ---------------------------------------------------------------------------

test("Closure: a guest confirmation alone does not close open repair work", () => {
  const tickets = [
    ticket({ id: "bridge", track: "bridge", status: "done", title: "Heater" }),
    ticket({ id: "repair", status: "in_progress" }),
  ];
  const s = closure.evaluateCaseClosure({ tickets, dispatched: true, guestConfirmed: true, guestToldFixed: false });
  assert.equal(s.canClose, false);
  assert.deepEqual(s.blockers.map((b) => b.ticketId), ["repair"]);
  assert.equal(s.source, "HOW_WE_WORK Rules: When a case is done");
});

test("Closure: fix done and guest told closes; internal follow-ups do not block", () => {
  const tickets = [
    ticket({ id: "repair", status: "done" }),
    ticket({ id: "comp", track: "internal", team: "Guest Communication", status: "queued", title: "Compensation" }),
  ];
  const s = closure.evaluateCaseClosure({ tickets, dispatched: true, guestConfirmed: false, guestToldFixed: true });
  assert.equal(s.canClose, true);
  assert.deepEqual(s.followUps.map((t) => t.id), ["comp"]);
});

test("Closure: no plan, an undispatched plan and an uninformed guest all block", () => {
  assert.equal(
    closure.evaluateCaseClosure({ tickets: [], dispatched: false, guestConfirmed: false, guestToldFixed: false })
      .blockers[0].id,
    "no-plan"
  );
  const s = closure.evaluateCaseClosure({
    tickets: [ticket({ status: "done" })],
    dispatched: false,
    guestConfirmed: false,
    guestToldFixed: false,
  });
  assert.deepEqual(s.blockers.map((b) => b.id), ["not-dispatched", "guest-not-told"]);
});

test("Closure: cases without a repair track use the bridge tickets", () => {
  const tickets = [ticket({ id: "b", track: "bridge", status: "in_progress" })];
  assert.deepEqual(closure.fixTickets(tickets).map((t) => t.id), ["b"]);
});

// ---------------------------------------------------------------------------
// Attention
// ---------------------------------------------------------------------------

test("Attention: overdue tickets, an urgent guest waiting and the emergency cadence", () => {
  const items = attention.evaluateAttention({
    tickets: [
      ticket({ id: "late", dueAt: new Date(SAT("10:00")).toISOString() }),
      ticket({ id: "ontime", dueAt: new Date(SAT("12:00")).toISOString() }),
      ticket({ id: "finished", status: "done", dueAt: new Date(SAT("09:00")).toISOString() }),
    ],
    dispatched: true,
    severity: "urgent",
    nowMs: SAT("10:40"),
    guestWaitingSinceMs: SAT("10:30"),
    emergency: true,
    lastGuestUpdateMs: SAT("10:05"),
    formatTime: fmt,
  });
  assert.deepEqual(items.map((i) => i.id), ["overdue-late", "guest-waiting", "emergency-cadence"]);
  assert.match(items[0].label, /since 10:00 \(40 min\)/);
  assert.equal(items[1].source, "HOW_WE_WORK Rules: How fast");
  assert.equal(items[2].source, "HOW_WE_WORK 11.4");
});

test("Attention: medium cases wait the working day, settled cases only check overdue work", () => {
  const base = {
    tickets: [],
    dispatched: true,
    nowMs: SAT("14:00"),
    guestWaitingSinceMs: SAT("10:00"),
    formatTime: fmt,
  };
  assert.equal(attention.evaluateAttention({ ...base, severity: "medium" }).length, 0);
  assert.equal(attention.evaluateAttention({ ...base, severity: "high" }).length, 1);
  assert.equal(attention.evaluateAttention({ ...base, severity: "high", settled: true }).length, 0);
});

// ---------------------------------------------------------------------------
// Data cross-checks
// ---------------------------------------------------------------------------

const situations = JSON.parse(fs.readFileSync(path.join(ROOT, "data", "situations.json"), "utf8"));
const unitOf = (id) => situations.find((s) => s.id === id).refs.unitResourceIds[0];

test("Signals: S02 low lock battery before today's arrival, S08 double booking, S04 works notice", () => {
  const s02 = signals.loadDataSignalsForUnit(unitOf("S02"));
  const battery = s02.find((i) => i.id.startsWith("lock-battery-"));
  assert.ok(battery, "battery signal");
  assert.equal(battery.level, "urgent");
  assert.match(battery.label, /Lindenhof 11 reports 9% battery/);
  assert.match(battery.label, /today from 15:00/);

  const s08 = signals.loadDataSignalsForUnit(unitOf("S08"));
  const dbl = s08.find((i) => i.id.startsWith("double-booking-"));
  assert.ok(dbl, "double booking signal");
  assert.match(dbl.source, /rsv-e4c67947410e/);
  assert.match(dbl.source, /rsv-35d51096e409/);
  assert.match(dbl.source, /HOW_WE_WORK 10\.1/);

  const s04 = signals.loadDataSignalsForUnit(unitOf("S04"));
  assert.ok(s04.some((i) => /Wartungsarbeiten Heizung Vorderhaus/.test(i.label)));
});

test("Signals: the back building does not get the front building notice, S01 stays quiet", () => {
  const s01 = signals.loadDataSignalsForUnit(unitOf("S01"));
  assert.equal(s01.length, 0);
  const s03 = signals.loadDataSignalsForUnit(unitOf("S03"));
  assert.ok(!s03.some((i) => /Vorderhaus/.test(i.label)));
});

test("Signals: cross-check context carries neighbour stays and the turnover clean", () => {
  const s05 = situations.find((s) => s.id === "S05");
  const ctx = signals.loadCrossCheckContext(unitOf("S05"), s05.refs.reservationResourceIds[0]);
  assert.ok(ctx.nearbyReservations.some((r) => r.resourceId === "rsv-844fbcc19919"));
  assert.ok(ctx.upcomingCleanings.some((j) => j.jobId === 31295767));
  assert.ok(ctx.emails.some((m) => /Türcode/.test(m.subject)));
});

test("Signals: access secrets are removed from a guest draft", () => {
  const secrets = signals.loadGuestDraftSecrets();
  const r = signals.redactGuestDraftSecrets("Your code 446749 works, the new door code is 8124#.", secrets);
  assert.equal(r.redacted, 2);
  assert.doesNotMatch(r.text, /446749|8124/);
  assert.match(r.text, /\[code removed\]/);
});

// ---------------------------------------------------------------------------
// One message, two concerns
// ---------------------------------------------------------------------------

test("Chat: a code question next to a wifi problem is split off, the wifi part stays", () => {
  const r = wizards.splitAccessCodeRequest(
    "The wifi is not working and I have a video call in one hour. Also what is the door code?"
  );
  assert.equal(r.applies, true);
  assert.match(r.rest, /wifi is not working/);
  assert.doesNotMatch(r.rest, /door code/);
  assert.equal(wizards.splitAccessCodeRequest("What is the door code?").applies, false);
  assert.equal(
    wizards.splitAccessCodeRequest("I am locked out, the keypad blinks red. What is the door code?").applies,
    false,
    "a lock-out stays a lock-out"
  );
});

// ---------------------------------------------------------------------------
// Recorded interpretations
// ---------------------------------------------------------------------------

test("Fixtures: every situation has a checked or recorded interpretation without secrets", async () => {
  const { CaseInterpretationSchema } = await load("lib/schemas.ts");
  const secrets = signals.loadGuestDraftSecrets();
  for (const s of situations) {
    const file =
      s.id === "S01"
        ? path.join(ROOT, "fixtures", "s01-interpretation.json")
        : path.join(ROOT, "fixtures", "interpretations", `${s.id}.json`);
    assert.ok(fs.existsSync(file), `${s.id} has a fixture`);
    const parsed = CaseInterpretationSchema.parse(JSON.parse(fs.readFileSync(file, "utf8")));
    const check = signals.redactGuestDraftSecrets(parsed.guestMessageDraft, secrets);
    assert.equal(check.redacted, 0, `${s.id} draft carries no access secret`);
    // "FRITZ!Box" is a product name; a sentence never ends with "!".
    assert.doesNotMatch(parsed.guestMessageDraft, /!(?=\s|$)/, `${s.id} draft has no exclamation mark`);
    for (const t of [...parsed.mitigate, ...parsed.repair]) {
      assert.ok(t.rule.trim().length > 0, `${s.id} task cites a source`);
      assert.doesNotMatch(t.rule, /^Unverified source/, `${s.id} citation verified`);
    }
  }
});

// ---------------------------------------------------------------------------
// Live store follows the same closure rule
// ---------------------------------------------------------------------------

test("Live: a guest confirmation keeps repair work open until the team closes it", async () => {
  const store = await load("lib/live-demo-store.ts");
  store.resetLiveCases();
  store.recordDemoChatTurn({
    sessionId: "s-closure",
    unitName: "Lindenhof Loft 31",
    userText: "Boiler F.28 came back after the reset",
    assistantReply: "I have passed this on.",
    handover: true,
    sources: [],
  });
  store.approveLiveDispatch("s-closure");
  const confirmed = store.confirmLiveGuestResolution("s-closure");
  const repair = confirmed.tickets.filter((t) => t.track === "repair" && !t.isPlanB && t.status !== "done");
  assert.ok(repair.length > 0, "repair stays open");
  assert.equal(confirmed.resolved, false, "not resolved while repair is open");
  assert.ok(confirmed.tickets.filter((t) => t.track === "bridge" && !t.isPlanB).every((t) => t.status === "done" || t.internalOnly));

  let latest = confirmed;
  for (const t of confirmed.tickets) {
    if (t.status !== "done") latest = store.updateLiveTicketStatus("s-closure", t.id, "done");
  }
  assert.equal(latest.resolved, true, "resolved once the team closed the repair");
});

test("Citations: a knowledge entry may be cited with its label and id", async () => {
  const data = await load("lib/data.ts");
  const unit = data.loadUnitWithInheritance("unt-6afae923ccc8");
  const r = data.checkRuleCitation(
    'HOW_WE_WORK 11.4; Knowledge entry: "Lindenhof: heating and hot water" (kne-354d3eb61abf)',
    { howWeWork: data.loadHowWeWork(), knowledgeTitles: ["Lindenhof: heating and hot water"], unit }
  );
  assert.equal(r.valid, true);
  assert.equal(r.normalized, "HOW_WE_WORK 11.4; Lindenhof: heating and hot water");
});

test("Guest card: relief done is not fixed; the guest confirms once the repair is done", async () => {
  const playbooks = await load("lib/playbooks.ts");
  const bp = playbooks.createPatternBlueprint("S01", "", "", "Anna", "Lindenhof Loft 31");
  let tickets = bp.initialTickets.map((t) => ({ ...t, status: "in_progress" }));
  let progress = { ...bp.initialProgress, reportedTime: "08:00", lastUpdatedAt: "08:00" };
  for (const t of tickets.filter((x) => x.track === "bridge" && !playbooks.isInternalTicket(x))) {
    tickets = tickets.map((x) => (x.id === t.id ? { ...x, status: "done" } : x));
    progress = playbooks.syncGuestProgressFromTicketUpdate({ ...t, status: "done" }, tickets, progress, "10:00");
  }
  assert.equal(progress.awaitingGuestConfirmation, false, "bridge done, repair open");
  for (const t of tickets.filter((x) => x.track === "repair" && !playbooks.isInternalTicket(x) && !x.isPlanB)) {
    tickets = tickets.map((x) => (x.id === t.id ? { ...x, status: "done" } : x));
    progress = playbooks.syncGuestProgressFromTicketUpdate({ ...t, status: "done" }, tickets, progress, "11:00");
  }
  assert.equal(progress.awaitingGuestConfirmation, true, "repair done");
  assert.equal(progress.currentStep, 3);
});

// ---------------------------------------------------------------------------
// Safety: deterministic tiers, thresholds and per-message verdicts
// ---------------------------------------------------------------------------

test("Safety tiers: unambiguous danger, access, unclear words and harmless questions", async () => {
  const km = await load("lib/keyword-match.ts");
  const tier = (t) => km.classifySafetyTier(t).tier;
  for (const t of [
    "I smell gas in the kitchen", "The kitchen is on fire", "There is smoke coming from the oven",
    "The CO alarm is going off", "Water is pouring from the ceiling", "The bathroom is flooded",
    "Sparks came out of the socket", "My child is unconscious", "My husband is bleeding a lot",
    "Mein Kind hat Atemnot", "I think I am having a heart attack", "My baby is locked inside the apartment",
    "Someone is trying to break in", "A man is threatening us at the door", "Einbrecher in der Wohnung",
    "The ceiling collapsed", "Ich rieche Gas", "Es brennt in der Küche",
  ]) assert.equal(tier(t), "danger", t);
  assert.equal(tier("We are locked out"), "access");
  for (const t of ["Die Steckdose brennt", "My son hurt his hand", "Can we call the police about the noise?", "There was some smoke earlier"]) {
    assert.equal(tier(t), "possible", t);
  }
  for (const t of [
    "Where is the fire extinguisher?", "Can I smoke on the balcony?", "Is there a police station nearby?",
    "The smoke detector is beeping", "Is the gas stove easy to use?", "What is the emergency number?",
    "Im Flur brennt noch Licht, wie mache ich es aus?",
  ]) assert.equal(tier(t), null, t);
});

test("Safety thresholds: danger is final, unclear words need the model, no model fails closed", async () => {
  const sa = await load("lib/safety-assessor.ts");
  assert.equal(sa.decideSafety("danger", 0.01), "danger", "the model cannot lower a danger keyword");
  assert.equal(sa.decideSafety("possible", null), "danger", "no model: fail closed");
  assert.equal(sa.decideSafety("possible", 0.7), "danger");
  assert.equal(sa.decideSafety("possible", 0.3), "urgent");
  assert.equal(sa.decideSafety("possible", 0.05), "clear");
  assert.equal(sa.decideSafety(null, 0.6), "urgent");
  assert.equal(sa.decideSafety(null, 0.9), "danger");
  assert.equal(sa.decideSafety(null, null), "clear");
  assert.equal(sa.decideSafety("access", 0.2), "access");
  assert.equal(sa.decideSafety("access", 0.8), "danger");
});

test("Safety verdicts: a cleared message never starts the emergency plan later, an escalated one always does", async () => {
  const sv = await load("lib/safety-verdicts.ts");
  const pb = await load("lib/playbooks.ts");
  sv.clearSafetyVerdicts();
  const fire = "My son burned his finger on the stove a bit";
  assert.equal(pb.detectSafetySignal(fire), "danger", "keywords alone fail closed");
  sv.registerSafetyVerdict(fire, "clear");
  assert.equal(pb.detectSafetySignal(fire), null);
  assert.equal(pb.detectSafetySignal(`Hello. ${fire}. Thanks`), null, "inside joined guest text too");
  const medical = "My father suddenly cannot move his left arm and speaks strangely";
  assert.equal(pb.detectSafetySignal(medical), null, "no keyword");
  sv.registerSafetyVerdict(medical, "danger");
  assert.equal(pb.detectSafetySignal(medical), "danger");
  sv.clearSafetyVerdicts();
});
