/*
 * Role-based sidebar filtering (lib/role-views.ts) and intake channel
 * tracking (/booking vs /guest in lib/live-demo-store.ts).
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
    if (spec.startsWith("@/lib/")) {
      return `from "${moduleUrl(`lib/${spec.slice(6)}.ts`)}"`;
    }
    if (
      !spec.startsWith(".") &&
      !spec.startsWith("node:") &&
      !spec.startsWith("data:") &&
      !spec.startsWith("file:")
    ) {
      return `from "${pathToFileURL(requireFromRoot.resolve(spec)).href}"`;
    }
    return full;
  });
  const { outputText } = ts.transpileModule(source, {
    compilerOptions: {
      module: ts.ModuleKind.ESNext,
      target: ts.ScriptTarget.ES2022,
    },
  });
  const url = `data:text/javascript;base64,${Buffer.from(outputText, "utf8").toString("base64")}`;
  cache.set(relPath, url);
  return url;
}
const load = (relPath) => import(moduleUrl(relPath));

process.env.ARBIO_LEARNING_IN_MEMORY = "1";
process.env.USE_FIXTURE = "1";

const roleViews = await load("lib/role-views.ts");
const store = await load("lib/live-demo-store.ts");

function makeCase(overrides = {}) {
  return {
    id: "CASE-01",
    sessionId: "s-11111111-1111-4111-8111-111111111111",
    createdAt: 1000,
    severity: "urgent",
    handover: true,
    planActivated: true,
    dispatchApproved: true,
    resolved: false,
    tickets: [
      { id: "t-pm", team: "Property Management", status: "in_progress" },
      { id: "t-co", team: "Central Ops", status: "done" },
      { id: "t-gc", team: "Guest Communication", status: "in_progress" },
    ],
    ...overrides,
  };
}

test("Role sidebar: specialist departments only see dispatched cases with their own tasks", () => {
  const dispatchedCase = makeCase();
  const undispatchedCase = makeCase({
    id: "CASE-02",
    sessionId: "s-22222222-2222-4222-8222-222222222222",
    dispatchApproved: false,
    tickets: [
      { id: "t-ge", team: "Guest Experience", status: "queued" },
      { id: "t-pm2", team: "Property Management", status: "queued" },
    ],
  });

  // Guest Experience has 0 tickets in dispatchedCase and undispatchedCase is not dispatched yet
  assert.equal(roleViews.departmentHasTask(dispatchedCase, "Guest Experience"), false);
  assert.equal(roleViews.departmentHasTask(undispatchedCase, "Guest Experience"), false);
  const geBuckets = roleViews.categorizeCasesForRole(
    [dispatchedCase, undispatchedCase],
    "Guest Experience"
  );
  assert.equal(geBuckets.assigned.length, 0);
  assert.equal(geBuckets.completed.length, 0);

  // Property Management sees only dispatchedCase (in assigned)
  const pmBuckets = roleViews.categorizeCasesForRole(
    [dispatchedCase, undispatchedCase],
    "Property Management"
  );
  assert.deepEqual(
    pmBuckets.assigned.map((c) => c.id),
    ["CASE-01"]
  );
  assert.equal(pmBuckets.completed.length, 0);

  // Central Ops finished its only ticket in dispatchedCase -> moves to completed
  const coBuckets = roleViews.categorizeCasesForRole(
    [dispatchedCase, undispatchedCase],
    "Central Ops"
  );
  assert.equal(coBuckets.assigned.length, 0);
  assert.deepEqual(
    coBuckets.completed.map((c) => c.id),
    ["CASE-01"]
  );

  // Guest Communication and All Roles see both cases across triage/in-progress queues
  const gcBuckets = roleViews.categorizeCasesForRole(
    [dispatchedCase, undispatchedCase],
    "Guest Communication"
  );
  assert.deepEqual(
    gcBuckets.newCases.map((c) => c.id),
    ["CASE-02"]
  );
  assert.deepEqual(
    gcBuckets.inProgress.map((c) => c.id),
    ["CASE-01"]
  );
});

test("Intake source: bookingcom vs arbio_guest binding persists on live cases", () => {
  const bookingSid = "s-aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa";
  const guestSid = "s-bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb";

  store.resetLiveCases(bookingSid);
  store.resetLiveCases(guestSid);

  store.bindLiveSessionChannel(bookingSid, "bookingcom");
  // Re-binding a different channel does not overwrite the original source
  store.bindLiveSessionChannel(bookingSid, "arbio_guest");
  assert.equal(store.liveSessionChannel(bookingSid), "bookingcom");

  const bookingCase = store.recordDemoChatTurn({
    sessionId: bookingSid,
    userText: "The boiler shows F.28 and heating is off.",
    assistantReply: "Checking with our team.",
    handover: true,
    sources: [],
  });
  assert.equal(bookingCase.intakeChannel, "bookingcom");
  assert.equal(
    roleViews.formatIntakeSource(bookingCase.intakeChannel).badge,
    "BOOKING.COM"
  );

  const guestCase = store.recordDemoChatTurn({
    sessionId: guestSid,
    userText: "Wifi is not working.",
    assistantReply: "Checking with our team.",
    handover: true,
    sources: [],
  });
  assert.equal(guestCase.intakeChannel, "arbio_guest");
  assert.equal(
    roleViews.formatIntakeSource(guestCase.intakeChannel).badge,
    "ARBIO /GUEST"
  );

  store.resetLiveCases(bookingSid);
  store.resetLiveCases(guestSid);
});
