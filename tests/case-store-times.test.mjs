import test from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import { createRequire } from "node:module";
import { pathToFileURL } from "node:url";
import ts from "typescript";

const ROOT = process.cwd();
const requireFromRoot = createRequire(path.join(ROOT, "package.json"));

/**
 * Transpiles a lib module and its "@/lib/..." imports into data: URLs.
 * Bare package imports (react) resolve from the project root.
 */
const moduleUrlCache = new Map();
function tsModuleUrl(relativePath) {
  if (moduleUrlCache.has(relativePath)) return moduleUrlCache.get(relativePath);
  let source = fs.readFileSync(path.join(ROOT, relativePath), "utf8");
  source = source.replace(/from\s+["']([^"']+)["']/g, (match, spec) => {
    if (spec.startsWith("@/lib/")) return `from "${tsModuleUrl(`lib/${spec.slice(6)}.ts`)}"`;
    if (spec.startsWith(".") || spec.startsWith("node:")) return match;
    return `from "${pathToFileURL(requireFromRoot.resolve(spec)).href}"`;
  });
  const { outputText } = ts.transpileModule(source, {
    compilerOptions: { module: ts.ModuleKind.ESNext, target: ts.ScriptTarget.ES2022 },
  });
  const url = `data:text/javascript;base64,${Buffer.from(outputText, "utf8").toString("base64")}`;
  moduleUrlCache.set(relativePath, url);
  return url;
}

const cs = await import(tsModuleUrl("lib/case-store.ts"));
const pb = await import(tsModuleUrl("lib/playbooks.ts"));

function s01Blueprint() {
  return pb.createPatternBlueprint(
    "S01",
    "The heating stops on a cold Saturday",
    "",
    "Anna",
    "Lindenhof Loft 31"
  );
}

function startS01(caseId, clockIso) {
  const bp = s01Blueprint();
  cs.startSimulation(caseId, "scripted", clockIso);
  cs.activateParallelPlan(
    caseId,
    bp.initialTickets,
    { ...bp.initialProgress, reportedTime: "07:48", lastUpdatedAt: "08:34" },
    true
  );
  return bp;
}

const guestTexts = (progress) =>
  [
    progress.helpOnTheWayTime ?? "",
    progress.guestStatusLine,
    progress.nowCardBody,
    progress.lastUpdateNotice ?? "",
    ...progress.guestActiveSteps.map((s) => `${s.label} ${s.timeWindow ?? ""}`),
  ].join(" | ");

test("Predefined store: the 11:40 event replayed at 17:30 shows no past 16:00 anywhere for the guest", () => {
  const bp = startS01("T-LATE", "2026-11-28T17:30:00+01:00");
  const ev = bp.operationalEvents.find((e) => e.id === "ev-s01-1140");
  cs.dispatchOperationalEvent("T-LATE", ev, { senderLabel: "Tomás Ribeiro", body: ev.teamMessage });
  const state = cs.getCaseStoreState("T-LATE");
  assert.doesNotMatch(guestTexts(state.progress), /16:00/);
  assert.equal(state.progress.helpOnTheWayTime, "CONFIRMING TIME");
  const msg = state.simulatedMessages.at(-1);
  assert.equal(msg.timeIso, "2026-11-28T17:30:00+01:00");
  assert.doesNotMatch(msg.body, /16:00/);
});

test("Predefined store: the 11:40 event at its own time keeps the 16:00 offer", () => {
  const bp = startS01("T-ONTIME", "2026-11-28T11:00:00+01:00");
  const ev = bp.operationalEvents.find((e) => e.id === "ev-s01-1140");
  cs.dispatchOperationalEvent("T-ONTIME", ev, { senderLabel: "Lena Hartmann", body: ev.teamMessage });
  const state = cs.getCaseStoreState("T-ONTIME");
  assert.match(state.progress.helpOnTheWayTime ?? "", /16:00/);
  assert.match(state.simulatedMessages.at(-1).body, /16:00/);
  assert.equal(state.simulatedMessages.at(-1).timeIso, "2026-11-28T11:40:00+01:00");
});

test("Predefined store: department drafts and unedited approvals are checked against the clock", () => {
  startS01("T-DRAFT", "2026-11-28T12:00:00+01:00");
  const tech = cs.getCaseStoreState("T-DRAFT").tickets.find((t) => t.id === "tkt-repair-tech");
  assert.ok(tech, "S01 has a technician ticket");
  const reply =
    "Haustechnik Kowalczyk can come today at 16:00 with the weekend surcharge (180 EUR call-out plus hours), or Monday 08:00 at the normal rate.";

  // Written at 12:00: 16:00 is still ahead.
  cs.submitDepartmentReply("T-DRAFT", tech.id, reply, "12:00");
  const pending = cs.getCaseStoreState("T-DRAFT").pendingGuestUpdates[0];
  assert.ok(pending);

  // Approved unedited at 17:30: the draft and its window are checked again.
  cs.advanceSimulatedClock("T-DRAFT", "2026-11-28T17:30:00+01:00");
  cs.approveGuestUpdateDraft("T-DRAFT", pending.id, pending.guestMessageDraft);
  const state = cs.getCaseStoreState("T-DRAFT");
  assert.doesNotMatch(guestTexts(state.progress), /16:00/);
  assert.doesNotMatch(state.simulatedMessages.at(-1).body, /16:00/);
  assert.equal(state.simulatedMessages.at(-1).timeIso, "2026-11-28T17:30:00+01:00");

  // Written at 17:30: the past time never reaches the draft.
  cs.submitDepartmentReply("T-DRAFT", tech.id, reply, "17:30");
  const late = cs.getCaseStoreState("T-DRAFT").pendingGuestUpdates[0];
  assert.doesNotMatch(late.guestMessageDraft, /16:00/);
  assert.ok(!cs.getCaseStoreState("T-DRAFT").pendingGuestUpdates.some((d) => /16:00/.test(d.targetTimeWindow ?? "")));
});

test("Predefined store: approving a draft never moves a done ticket back", () => {
  startS01("T-DONE", "2026-11-28T12:00:00+01:00");
  const ticket = cs.getCaseStoreState("T-DONE").tickets.find((t) => t.track === "bridge");
  cs.updateTicketStatusInStore("T-DONE", ticket.id, "done");
  cs.submitDepartmentReply("T-DONE", ticket.id, "Heater delivered to the bedroom.");
  const pending = cs.getCaseStoreState("T-DONE").pendingGuestUpdates[0];
  cs.approveGuestUpdateDraft("T-DONE", pending.id);
  const after = cs.getCaseStoreState("T-DONE").tickets.find((t) => t.id === ticket.id);
  assert.equal(after.status, "done");
  assert.doesNotMatch(cs.getCaseStoreState("T-DONE").progress.lastUpdateNotice ?? "", /approved/i);
});

test("Predefined store: required events gate the 16:45 note; team replies follow the simulated clock", () => {
  const bp = startS01("T-GATE", "2026-11-28T09:00:00+01:00");
  const ev1645 = bp.operationalEvents.find((e) => e.id === "ev-s01-1645");
  assert.equal(cs.dispatchOperationalEvent("T-GATE", ev1645), null);
  assert.deepEqual(cs.missingRequiredEventIds(cs.getCaseStoreState("T-GATE"), ev1645), ["ev-s01-1140"]);

  const replyIso = cs.nextSimulatedReplyIso("T-GATE", "2026-11-28T08:00:00+01:00");
  assert.equal(replyIso, "2026-11-28T09:00:00+01:00");
  cs.appendTeamGuestMessage("T-GATE", "We are on it.", replyIso);
  assert.equal(
    cs.nextSimulatedReplyIso("T-GATE", "2026-11-28T08:00:00+01:00"),
    "2026-11-28T09:01:00+01:00"
  );
  const state = cs.getCaseStoreState("T-GATE");
  assert.equal(state.simulatedMessages.filter((m) => m.body === "We are on it.").length, 1);
});

test("Predefined store: no event before dispatch; the triage card has a guest title", () => {
  const bp = s01Blueprint();
  cs.startSimulation("T-NODISPATCH", "scripted", "2026-11-28T09:00:00+01:00");
  cs.activateParallelPlan(
    "T-NODISPATCH",
    bp.initialTickets,
    { ...bp.initialProgress, reportedTime: "07:48", lastUpdatedAt: "09:00" },
    false
  );
  const ev = bp.operationalEvents.find((e) => e.id === "ev-s01-1140");
  assert.equal(cs.dispatchOperationalEvent("T-NODISPATCH", ev), null);
  const state = cs.getCaseStoreState("T-NODISPATCH");
  assert.equal(state.dispatchApproved, false);
  assert.deepEqual(state.appliedEventIds, []);

  const triage = pb.createPatternBlueprint("S12", "An old promise", "", "Owen", "Hofgarten Classic 3");
  assert.equal(triage.patternId, "general_triage");
  cs.startSimulation("T-TRIAGE", "scripted", "2026-11-28T08:20:00+01:00");
  cs.activateParallelPlan(
    "T-TRIAGE",
    triage.initialTickets,
    { ...triage.initialProgress, reportedTime: "08:12", lastUpdatedAt: "08:20" }
  );
  assert.equal(cs.getCaseStoreState("T-TRIAGE").progress.patternLabel, "Your request");
});

test("Predefined store: a scripted guest message older than the clock is skipped, the chat stays in time order", () => {
  const bp = startS01("T-ORDER", "2026-11-28T08:34:00+01:00");
  const guest = (id, at) => ({
    id,
    role: "guest",
    senderLabel: "Guest",
    body: `chip ${id}`,
    timeIso: at,
    source: "guest_chip",
    chipId: id,
  });
  // Demo order: 09:11 chip, then the 11:40 event, then the 13:30 chip.
  assert.equal(cs.appendSimulatedMessage("T-ORDER", guest("c0911", "2026-11-28T09:11:00+01:00")), true);
  const ev = bp.operationalEvents.find((e) => e.id === "ev-s01-1140");
  cs.dispatchOperationalEvent("T-ORDER", ev, { senderLabel: "Lena Hartmann", body: ev.teamMessage });
  // 10:20 is now in the past: refused, not appended below the 11:40 message.
  const state1 = cs.getCaseStoreState("T-ORDER");
  assert.equal(cs.isScriptedChipAvailable(state1, "2026-11-28T10:20:00+01:00"), false);
  assert.equal(cs.appendSimulatedMessage("T-ORDER", guest("c1020", "2026-11-28T10:20:00+01:00")), false);
  assert.equal(cs.isScriptedChipAvailable(state1, "2026-11-28T13:30:00+01:00"), true);
  assert.equal(cs.appendSimulatedMessage("T-ORDER", guest("c1330", "2026-11-28T13:30:00+01:00")), true);

  const state = cs.getCaseStoreState("T-ORDER");
  const times = state.simulatedMessages.map((m) => Date.parse(m.timeIso));
  assert.deepEqual(times, [...times].sort((a, b) => a - b));
  assert.deepEqual(state.sentChipIds, ["c0911", "c1330"]);
});
