/*
 * Apartment list and stay view (lib/stays.ts), the session-to-unit binding
 * of the live chat (lib/live-demo-store.ts) and the unit gate of the
 * step-by-step guides (lib/demo-wizards.ts).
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


const stays = await load("lib/stays.ts");
const store = await load("lib/live-demo-store.ts");
const wizards = await load("lib/demo-wizards.ts");
const signals = await load("lib/data-signals.ts");

test("Stays: every unit is listed with its current or next booking", () => {
  const list = stays.listStays();
  assert.equal(list.length, 10);
  assert.deepEqual([...new Set(list.map((s) => s.cityName))], ["Berlin", "Wien"]);
  const loft = list.find((s) => s.unitId === "unt-a80ad179fd0b");
  assert.equal(loft.guestFirstName, "Anna");
  assert.equal(loft.status.kind, "staying");
  assert.equal(loft.status.detail, "Night 3 of 5.");
  const studio = list.find((s) => s.unitId === "unt-04d1cfc2733a");
  assert.equal(studio.status.kind, "arrives_today");
  for (const s of list) assert.ok(s.photo === null || s.photo === `/units/${s.unitId}.jpg`);
});

test("Stays: verified stay view provides structured wifi and lock credentials per unit", () => {
  for (const id of stays.listUnitIds()) {
    const stay = stays.loadStay(id);
    assert.ok(stay, id);
    assert.ok(stay.wifiCredential, `${id} has wifiCredential`);
    assert.equal(stay.wifiCredential.kind, "wifi");
    assert.equal(stay.wifiCredential.label, "WIFI PASSWORD");
    assert.ok(stay.wifiCredential.value.length > 0);
    assert.ok(Array.isArray(stay.lockCredentials), `${id} has lockCredentials array`);
  }
  const loft31 = stays.loadStay("unt-a80ad179fd0b");
  assert.equal(loft31.wifiCredential.value, "Dachboden-3376");
  assert.equal(loft31.lockCredentials[0].kind, "lock");
  assert.equal(loft31.lockCredentials[0].value, "446749");
  assert.equal(stays.loadStay("unt-000000000000"), null);
  assert.equal(stays.loadStay("../data/units"), null);
});

test("Binding: a session keeps the apartment it was started for", () => {
  store.resetLiveCases();
  const sid = "s-11111111-2222-4333-8444-555555555555";
  assert.equal(store.bindLiveSessionUnit(sid, "unt-7c8c5824772c"), "unt-7c8c5824772c");
  assert.equal(store.bindLiveSessionUnit(sid, "unt-a80ad179fd0b"), "unt-7c8c5824772c", "second bind is ignored");
  const c = store.recordDemoChatTurn({
    sessionId: sid,
    unitName: "Lindenhof Loft 31",
    userText: "The washing machine does not work",
    assistantReply: "I have passed this on.",
    handover: true,
    sources: [],
  });
  assert.equal(c.unitId, "unt-7c8c5824772c");
  assert.equal(c.unitName, "Hofgarten Family 7");
  assert.equal(c.cityName, "Wien");
  assert.equal(store.liveSessionUnitId(sid), "unt-7c8c5824772c");
});

test("Guides: Loft 31 guides only for Loft 31, the safety triage for every unit", () => {
  assert.equal(wizards.wizardAllowedForUnit("heating_boiler", "unt-a80ad179fd0b"), true);
  assert.equal(wizards.wizardAllowedForUnit("heating_boiler", "unt-7c8c5824772c"), false);
  assert.equal(wizards.wizardAllowedForUnit("wifi_internet", "unt-467bd4d4d64f"), false);
  assert.equal(wizards.wizardAllowedForUnit("stay_requests", "unt-cab3955b7c25"), false);
  assert.equal(wizards.wizardAllowedForUnit("building_emergency", "unt-cab3955b7c25"), true);
});
