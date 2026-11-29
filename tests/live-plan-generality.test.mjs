/*
 * Generality of the live plan: every apartment x every common request gets a
 * plan that cites the HOW_WE_WORK section that fits, from the rules and the
 * unit's own data (no per-case or per-message plan). Also the conversion of
 * a model plan into tickets (lib/live-plan.ts).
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



const store = await load("lib/live-demo-store.ts");
const livePlan = await load("lib/live-plan.ts");
const data = await load("lib/data.ts");

const UNITS = {
  "Lindenhof Loft 31 (own gas boiler)": "unt-a80ad179fd0b",
  "Lindenhof Balcony 21 (central heating)": "unt-6afae923ccc8",
  "Kanalblick Loft (district heating)": "unt-01c572fed84c",
  "Kanalblick Work and Stay": "unt-467bd4d4d64f",
  "Hofgarten Classic 3 (Vienna, central heating)": "unt-a3bd2dc97b50",
  "Hofgarten Penthouse (Vienna, floor heating)": "unt-f7264edf7620",
  "Stadtbahn Studio (Vienna, night storage)": "unt-cab3955b7c25",
};

/** Request -> HOW_WE_WORK section every plan must cite (heating by heating type). */
const REQUESTS = [
  { text: "The wifi is down and I have a call.", section: () => "8" },
  { text: "The dishwasher is broken.", section: () => "7" },
  { text: "I am locked out, the keypad blinks red.", section: () => "6" },
  { text: "Can I check out at 13:00 tomorrow?", section: () => "1" },
  { text: "The flat is not clean, the bathroom is dirty.", section: () => "9" },
  { text: "We arrived and there are other guests in the apartment.", section: () => "10" },
  {
    text: "The heating is not working, the radiators are cold.",
    section: (heating) => (heating === "building" ? "11" : "7"),
  },
];

let n = 0;
for (const [unitLabel, unitId] of Object.entries(UNITS)) {
  const heating = (await load("lib/playbooks.ts")).heatingTypeFromTechnical(
    data.loadUnitWithInheritance(unitId).profile.technical
  );
  for (const req of REQUESTS) {
    test(`Rule plan: ${unitLabel} / "${req.text}"`, () => {
      const sid = `s-00000000-0000-4000-8000-${String(++n).padStart(12, "0")}`;
      store.bindLiveSessionUnit(sid, unitId);
      const c = store.recordDemoChatTurn({
        sessionId: sid,
        unitName: "ignored",
        userText: req.text,
        assistantReply: "I have passed this on.",
        handover: true,
        sources: [],
      });
      assert.equal(c.unitId, unitId);
      assert.ok(c.tickets.length > 0, "a plan exists");
      const section = req.section(heating);
      const cites = c.tickets.some((t) => new RegExp(`HOW_WE_WORK ${section}(\\.|\\b)`).test(t.rule));
      assert.ok(cites, `cites HOW_WE_WORK ${section}: ${c.tickets.map((t) => t.rule).join(" | ")}`);
      assert.notEqual(c.patternLabel, "Guest Request Triage", "a specific plan, not only triage");
      // Local work goes to the on-call person of the unit's city.
      const city = data.loadUnitWithInheritance(unitId).inherited.cityName;
      const pm = c.tickets.filter((t) => t.team === "Property Management").map((t) => t.owner);
      for (const owner of pm) {
        assert.equal(owner, city === "Wien" ? "Katharina Gruber" : "Sophie Wendt", `PM owner in ${city}`);
      }
    });
  }
}

test("Model plan: tasks become tickets with their rule, team, owner and visibility", () => {
  const ctx = data.loadLiveContextForInterpret({
    caseKey: "CASE-T",
    unitId: "unt-a3bd2dc97b50",
    reservationId: null,
    messages: [{ id: "m1", role: "user", text: "The heating is cold.", timestamp: "10:30" }],
    nowIso: "2026-11-28T10:30:00+01:00",
  });
  assert.equal(ctx.unit.inherited.cityName, "Wien");
  assert.ok(ctx.howWeWork.sections.length >= 11, "every section is given to the model");
  const tickets = livePlan.ticketsFromTasks(
    [
      { action: "Ask whether neighbours are affected.", team: "Guest Communication", person: null, dueInMinutes: 5, rule: "HOW_WE_WORK 11.2" },
    ],
    [
      { action: "Call Installateur Wagner for a visit.", team: "Installateur Wagner", person: null, dueInMinutes: 60, rule: "HOW_WE_WORK 7.3" },
      { action: "Decide compensation within the limits.", team: "Guest Communication", person: null, dueInMinutes: 240, rule: "HOW_WE_WORK Rules: Compensation" },
      { action: "Check the budget.", team: "Property Management", person: "Katharina Gruber", dueInMinutes: 30, rule: "Unverified source: HOW_WE_WORK 99" },
    ],
    ctx
  );
  assert.equal(tickets[0].track, "bridge");
  assert.equal(tickets[0].dueLabel, "AT ONCE");
  assert.equal(tickets[1].team, "Property Management");
  assert.equal(tickets[1].owner, "Katharina Gruber");
  assert.match(tickets[1].internalNote, /External partner: Installateur Wagner/);
  assert.equal(tickets[2].track, "internal");
  assert.equal(tickets[2].guestVisible, false);
  assert.equal(tickets[3].shiftOwned, false);
  assert.match(tickets[3].internalNote, /did not pass the check/);
  for (const t of tickets) assert.ok(t.rule.length > 0);
});

test("Model plan: never replaces a dispatched or emergency plan", () => {
  const sid = "s-99999999-0000-4000-8000-000000000001";
  store.bindLiveSessionUnit(sid, "unt-a80ad179fd0b");
  const c = store.recordDemoChatTurn({
    sessionId: sid, unitName: "x", userText: "The dishwasher is broken.",
    assistantReply: "I have passed this on.", handover: true, sources: [],
  });
  const sig = store.livePlanSignature(c);
  store.approveLiveDispatch(sid);
  const refused = store.applyModelPlan(sid, {
    tickets: c.tickets, model: "m", summary: "s", caseType: "t", severity: "high",
    scope: "unit", citationIssues: 0, basedOnSignature: sig,
  });
  assert.equal(refused, null);

  const sid2 = "s-99999999-0000-4000-8000-000000000002";
  store.bindLiveSessionUnit(sid2, "unt-a80ad179fd0b");
  const gas = store.recordDemoChatTurn({
    sessionId: sid2, unitName: "x", userText: "I smell gas in the kitchen",
    assistantReply: "Call 112.", handover: true, sources: [],
  });
  assert.equal(store.canReplaceWithModelPlan(gas), false);
});
