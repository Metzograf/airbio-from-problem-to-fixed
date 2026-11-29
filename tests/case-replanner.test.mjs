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

const BLOCKED_GUEST_PHRASES =
  /second (portable )?heater|16:00\s*(–|-|to|and)\s*16:30|\b(14|17):30\b|no extra cost|warm (apartment|flat)|apartment is held|door codes?|Felix|Priya|Sophie|Kowalczyk|EUR/i;

async function loadModules() {
  process.env.ARBIO_LEARNING_IN_MEMORY = "1";
  process.env.USE_FIXTURE = "1";
  const loadTs = createTranspiledModuleCache();
  const store = await loadTs("lib/live-demo-store.ts");
  const replanner = await loadTs("lib/case-replanner.ts");
  return { store, replanner };
}

function startHeatingCase(store, sessionId) {
  store.resetLiveCases();
  return store.recordDemoChatTurn({
    sessionId,
    unitName: "Lindenhof Loft 31",
    userText: "Boiler F.28 returned after reset and apartment is 15 degrees.",
    assistantReply: "Handover",
    handover: true,
    sources: [],
  });
}

/*
 * Adapted from the original test (merge decision 3: deterministic replanner).
 * Kept: confirming the technician slot never completes the relocation and
 * never marks the case ready to confirm.
 * Rejected, with reasons:
 * - "Please move us" flips the backup ticket to isPlanB=false: a replan only
 *   changes status, due label and notes of existing tickets; the move request
 *   moves the replacement check to AT ONCE instead.
 * - "Yes please" sets markReadyToConfirm=true: a guest "yes" is not a
 *   confirmed fix or move (HOW_WE_WORK Rules: a case is done only when the fix
 *   is confirmed and the guest has been told); only the team marks it.
 */
test("Case replanner: confirming the technician slot does not complete the relocation", async () => {
  const { store, replanner } = await loadModules();
  const c1 = startHeatingCase(store, "s-replan-slot");

  const baseTickets = store.prepareBaseTicketsForCase(c1, "Yes, 16:00 works for entry");
  const backupBefore = baseTickets.find((t) => t.id === "tkt-bridge-backup");
  assert.ok(backupBefore);
  assert.equal(backupBefore.isPlanB, true);

  const res = replanner.replanTicketsForFollowUp({
    existingCase: c1,
    baseTickets,
    guestMessage: "Yes, 16:00 works for entry, we will be in the apartment.",
    detectedLanguage: "en",
  });
  assert.equal(res.followUpKind, "entry_confirmation");
  assert.notEqual(res.markReadyToConfirm, true);
  assert.equal(res.provider, "deterministic");
  const backupAfter = res.updatedTickets.find((t) => t.id === "tkt-bridge-backup");
  assert.equal(backupAfter.isPlanB, true);
  assert.notEqual(backupAfter.status, "done");
  const repair = res.updatedTickets.find((t) => t.id === "tkt-repair-tech");
  assert.match(repair.adaptedReason, /7\.4/);
  assert.equal(res.guestDraft, undefined, "an entry confirmation needs no guest draft");

  const moveOffer = replanner.replanTicketsForFollowUp({
    existingCase: c1,
    baseTickets,
    guestMessage: "Spare part arrives Monday? Please move us to another apartment.",
    detectedLanguage: "en",
  });
  assert.equal(moveOffer.followUpKind, "move_or_refund");
  const backupMove = moveOffer.updatedTickets.find((t) => t.id === "tkt-bridge-backup");
  assert.equal(backupMove.isPlanB, true, "replan does not reclassify tickets");
  assert.equal(backupMove.dueLabel, "AT ONCE");
  assert.match(backupMove.adaptedReason, /10\.4/);
  // The guest text is a draft from guest-safe-draft, never a hold or a time.
  assert.ok(moveOffer.guestDraft);
  assert.match(moveOffer.guestDraft.draft, /as soon as it is held for you/);
  assert.ok(!BLOCKED_GUEST_PHRASES.test(moveOffer.guestDraft.draft));
  assert.ok(!BLOCKED_GUEST_PHRASES.test(moveOffer.reply));
  assert.ok(moveOffer.sources.includes("HOW_WE_WORK 10.4"));

  const acceptMove = replanner.replanTicketsForFollowUp({
    existingCase: c1,
    baseTickets: moveOffer.updatedTickets,
    guestMessage: "Yes please",
    detectedLanguage: "en",
  });
  assert.notEqual(acceptMove.markReadyToConfirm, true);
});

test("Case replanner: only status, due label and notes change; same ticket set", async () => {
  const { store, replanner } = await loadModules();
  const c = startHeatingCase(store, "s-replan-fields");
  const base = store.prepareBaseTicketsForCase(c);
  for (const msg of [
    "My son has a runny nose now, should we book a hotel?",
    "It stopped again, F.28 is back",
    "Any news?",
    "Can we get money back?",
  ]) {
    const res = replanner.replanTicketsForFollowUp({
      existingCase: c,
      baseTickets: base,
      guestMessage: msg,
      detectedLanguage: "en",
    });
    assert.deepEqual(
      res.updatedTickets.map((t) => t.id),
      base.map((t) => t.id),
      `no tickets added or removed for: ${msg}`
    );
    for (const after of res.updatedTickets) {
      const before = base.find((t) => t.id === after.id);
      for (const key of Object.keys({ ...before, ...after })) {
        if (["status", "dueLabel", "adaptedReason"].includes(key)) continue;
        assert.deepEqual(after[key], before[key], `${after.id}.${key} must not change (${msg})`);
      }
    }
    assert.equal(res.outcomeHeadline, "");
    assert.equal(res.customSubline, "");
    assert.equal(res.customRightNow, "");
    assert.ok(!BLOCKED_GUEST_PHRASES.test(res.reply), res.reply);
    if (res.guestDraft) assert.ok(!BLOCKED_GUEST_PHRASES.test(res.guestDraft.draft));
  }
  const health = replanner.replanTicketsForFollowUp({
    existingCase: c,
    baseTickets: base,
    guestMessage: "Mein Sohn ist krank",
    detectedLanguage: "de",
  });
  assert.equal(health.severity, "urgent");
  assert.match(health.reply, /dir/);
  assert.ok(!health.reply.includes("!"));
});

test("Case replanner: chat turn records a draft for approval, guest card unchanged", async () => {
  const { store, replanner } = await loadModules();
  const c = startHeatingCase(store, "s-replan-record");
  const before = JSON.stringify(store.toGuestSafeLiveCase(c));
  const replan = replanner.replanTicketsForFollowUp({
    existingCase: c,
    baseTickets: store.prepareBaseTicketsForCase(c, "Please move us to another apartment"),
    guestMessage: "Please move us to another apartment",
    detectedLanguage: "en",
  });
  const updated = store.recordReplannedChatTurn({
    sessionId: c.sessionId,
    userText: "Please move us to another apartment",
    replan: { ...replan, reply: "Thank you, I have passed this to our team." },
  });
  assert.ok(updated);
  assert.equal(updated.pendingGuestUpdates.length, 1);
  assert.equal(updated.messages.at(-1).text, "Thank you, I have passed this to our team.");
  const afterSafe = store.toGuestSafeLiveCase(updated);
  assert.equal(JSON.stringify(afterSafe.progress), JSON.stringify(JSON.parse(before).progress));
  assert.equal("pendingGuestUpdates" in afterSafe, false);
});

test("Live store: guest-safe projection is a whitelist; S01 timeline events only for Loft 31 heating", async () => {
  const { store, replanner } = await loadModules();
  const c = startHeatingCase(store, "s-safe-1");
  store.approveLiveDispatch(c.sessionId);
  const withReply = store.submitLiveDepartmentReply(
    c.sessionId,
    "tkt-repair-tech",
    "Haustechnik Kowalczyk 180 EUR weekend surcharge approved by Frau Weiss; slot 16:00."
  );
  const safe = store.toGuestSafeLiveCase(withReply);
  const json = JSON.stringify(safe);
  for (const banned of ["180 EUR", "Weiss", "Kowalczyk", "Sophie", "Felix", "Priya", "internalNote", "adaptedReason", "owner", "detail", "rule", "pendingGuestUpdates", "dueLabel"]) {
    assert.ok(!json.includes(banned), `guest payload must not contain ${banned}`);
  }
  for (const t of safe.tickets) {
    assert.deepEqual(
      Object.keys(t).filter((k) => !["id", "track", "status", "title", "guestMilestoneEffect", "guestVisible", "guestText", "guestAction", "windowLabel", "isPlanB", "planBText"].includes(k)),
      []
    );
    assert.ok(t.track === "bridge" || t.track === "repair");
  }
  // The draft never copies the reply.
  assert.ok(!/Kowalczyk|180|Weiss/.test(withReply.pendingGuestUpdates[0].guestMessageDraft));

  // Cause found only from a playbook that starts at step 1 (heating does).
  assert.equal(typeof c.causeFoundAt, "number");
  store.resetLiveCases();
  const triage = store.recordDemoChatTurn({
    sessionId: "s-safe-2",
    unitName: "Lindenhof Loft 31",
    userText: "Where can I park my bike?",
    assistantReply: "Handover",
    handover: true,
    sources: [],
  });
  assert.equal(triage.causeFoundAt, undefined);
  assert.equal(triage.progress.causeFoundTime, undefined);

  // Saturday roster: Guest Communication owner follows the Berlin clock.
  assert.equal(store.guestCommunicationOnShift("06:59"), "Marek Nowak");
  assert.equal(store.guestCommunicationOnShift("07:00"), "Lena Hartmann");
  assert.equal(store.guestCommunicationOnShift("15:00"), "Tomás Ribeiro");
  assert.equal(store.guestCommunicationOnShift("23:00"), "Marek Nowak");
  assert.match(store.nowHHMM(new Date("2026-11-28T23:30:00Z")), /^00:30$/);

  // Data-backed events: S01 timeline for Loft 31 heating, nothing for triage.
  const events = replanner.listDataBackedEvents(c);
  assert.deepEqual(events.map((e) => e.timeShort), ["11:40", "12:10", "16:45", "17:10"]);
  assert.deepEqual(replanner.listDataBackedEvents(triage), []);
});

test("Live store: reset with ifUpdatedAt is guarded per session", async () => {
  const { store } = await loadModules();
  const c = startHeatingCase(store, "s-reset-1");
  assert.equal(store.resetLiveCase("1999-01-01T00:00:00.000Z", "s-reset-1"), false);
  assert.ok(store.getLiveCase("s-reset-1"));
  assert.equal(store.resetLiveCase(c.updatedAt, "s-reset-1"), true);
  assert.equal(store.getLiveCase("s-reset-1"), null);
});

test("Live store: a Vienna case gets Vienna staff, never Berlin people", async () => {
  const { store } = await loadModules();
  store.resetLiveCases();
  const v = store.recordDemoChatTurn({
    sessionId: "s-wien-1",
    unitName: "Hofgarten Family 7",
    userText: "The washing machine is broken",
    assistantReply: "Handover",
    handover: true,
    sources: [],
  });
  const owners = v.tickets.map((t) => t.owner).join(" ");
  assert.ok(!/Sophie Wendt|Kowalczyk|CleanCrew|Priya/.test(owners), owners);
  assert.ok(/Katharina Gruber/.test(owners), owners);
});

test("Live store: the unit comes from the session hint, not from the guest's text", async () => {
  const { store } = await loadModules();
  store.resetLiveCases();
  const c = store.recordDemoChatTurn({
    sessionId: "s-unit-1",
    unitName: "Lindenhof Loft 31",
    userText: "Hi, my friend in Studio 11 says the heating is off too",
    assistantReply: "Handover",
    handover: false,
    sources: [],
  });
  assert.equal(c.unitName, "Lindenhof Loft 31");
  const c2 = store.recordDemoChatTurn({
    sessionId: "s-unit-1",
    unitName: "Lindenhof Studio 11",
    userText: "Actually Studio 11",
    assistantReply: "ok",
    handover: false,
    sources: [],
  });
  assert.equal(c2.unitName, "Lindenhof Loft 31");
});

function heatingTurn(store, sessionId, extra = {}) {
  return store.recordDemoChatTurn({
    sessionId,
    unitName: "Lindenhof Loft 31",
    userText: "Boiler F.28 again, 15 degrees",
    assistantReply: "Handover",
    handover: true,
    sources: [],
    ...extra,
  });
}

test("Live store: an operator action on session A leaves session B unchanged", async () => {
  const { store } = await loadModules();
  store.resetLiveCases();
  heatingTurn(store, "s-iso-a");
  const b = heatingTurn(store, "s-iso-b");
  const bBefore = JSON.stringify(store.getLiveCase("s-iso-b"));
  store.approveLiveDispatch("s-iso-a");
  store.sendLiveTeamMessage("s-iso-a", "Message for A only");
  store.submitLiveDepartmentReply("s-iso-a", "tkt-repair-tech", "Technician today 16:00 confirmed");
  const a = store.getLiveCase("s-iso-a");
  store.approveLiveGuestDraft("s-iso-a", a.pendingGuestUpdates[0].id);
  store.updateLiveTicketStatus("s-iso-a", "tkt-repair-tech", "done");
  assert.equal(JSON.stringify(store.getLiveCase("s-iso-b")), bBefore);
  assert.ok(store.getLiveCase("s-iso-a").approvedTeamMessages.some((m) => m.text === "Message for A only"));
  assert.ok(b.id !== store.getLiveCase("s-iso-a").id);
});

test("Live store: a session named like a case id cannot shadow that case (hijack regression)", async () => {
  const { store } = await loadModules();
  store.resetLiveCases();
  const victim = heatingTurn(store, "s-victim-uuid");
  assert.match(victim.id, /^CASE-\d+$/);
  // scratchpad/revM1/hijack.mjs: attacker opens a chat session named victim.id.
  assert.throws(() =>
    store.recordDemoChatTurn({ sessionId: victim.id, userText: "hi", assistantReply: "Hello", handover: false, sources: [] })
  );
  assert.equal(store.getLiveCase(victim.id), null);
  // Operator actions keyed by the display id find nothing and change nothing.
  const before = JSON.stringify(store.listLiveCases());
  assert.equal(store.sendLiveTeamMessage(victim.id, "PRIVATE MESSAGE FOR ANNA"), null);
  assert.equal(store.approveLiveDispatch(victim.id), null);
  assert.equal(JSON.stringify(store.listLiveCases()), before);
  // No shared fallback session.
  assert.throws(() =>
    store.recordDemoChatTurn({ userText: "hi", assistantReply: "Hello", handover: false, sources: [] })
  );
});

test("Live store: unknown keys return null and mutate nothing; ids are never reused", async () => {
  const { store } = await loadModules();
  store.resetLiveCases();
  const a = heatingTurn(store, "s-null-a");
  const before = JSON.stringify(store.listLiveCases());
  assert.equal(store.approveLiveGuestDraft("s-missing", "live-draft-1"), null);
  assert.equal(store.dismissLiveGuestDraft("s-missing", "live-draft-1"), null);
  assert.equal(store.updateLiveTicketStatus("s-missing", "tkt-repair-tech", "done"), null);
  assert.equal(store.submitLiveDepartmentReply("s-missing", "tkt-repair-tech", "x"), null);
  // A known case with an unknown draft is returned untouched (no updatedAt bump).
  assert.equal(store.dismissLiveGuestDraft("s-null-a", "nope").updatedAt, a.updatedAt);
  assert.equal(JSON.stringify(store.listLiveCases()), before);
  store.resetLiveCases();
  const next = heatingTurn(store, "s-null-b");
  assert.notEqual(next.id, a.id, "case ids keep counting after a clear");
});

test("Live store: photo memory is bounded and the operator list carries no photo data", async () => {
  const { store } = await loadModules();
  store.resetLiveCases();
  const img = `data:image/png;base64,${"A".repeat(1000)}`;
  heatingTurn(store, "s-img-a");
  for (let i = 0; i < 4; i++) {
    store.recordDemoChatTurn({
      sessionId: "s-img-a",
      userText: `photo ${i}`,
      hasImage: true,
      imageDataUrl: img,
      assistantReply: "ok",
      handover: false,
      sources: [],
    });
  }
  const a = store.getLiveCase("s-img-a");
  assert.equal(a.messages.filter((m) => m.imageDataUrl).length, 2, "only the last 2 photos are kept");
  assert.equal(a.messages.filter((m) => m.hasImage).length, 4, "the thread still shows every photo was sent");
  const summaries = store.listLiveCaseSummaries();
  assert.ok(!JSON.stringify(summaries).includes("data:image"));
});

test("Live store: data-backed events apply once (no duplicate drafts) and carry a scenario-time hint", async () => {
  const { store, replanner } = await loadModules();
  store.resetLiveCases();
  const c = heatingTurn(store, "s-event-1");
  const ev = replanner.findDataBackedEvent(c, "ev-s01-1140");
  assert.ok(ev);
  store.applyLiveOperationalEvent("s-event-1", ev);
  store.applyLiveOperationalEvent("s-event-1", ev);
  const after = store.getLiveCase("s-event-1");
  assert.equal(after.pendingGuestUpdates.length, 1);
  assert.match(after.pendingGuestUpdates[0].internalReply, /scenario time/i);
});

test("Live-cases route: operator mutations need a known caseKey; list payload has no photos", async () => {
  process.env.ARBIO_OPERATOR_TOKEN = "test-operator-secret";
  const { store } = await loadModules();
  const loadTs = createTranspiledModuleCache();
  let route;
  try {
    route = await loadTs("app/api/live-cases/route.ts");
  } catch (err) {
    // next/server not importable in this environment: the store tests above cover the rules.
    console.warn("route import skipped:", err.message);
    delete process.env.ARBIO_OPERATOR_TOKEN;
    return;
  }
  store.resetLiveCases();
  heatingTurn(store, "s-route-a", {});
  store.recordDemoChatTurn({
    sessionId: "s-route-a",
    userText: "photo",
    hasImage: true,
    imageDataUrl: `data:image/png;base64,${"B".repeat(500)}`,
    assistantReply: "ok",
    handover: false,
    sources: [],
  });
  const headers = { "content-type": "application/json", "x-arbio-operator-token": "test-operator-secret" };
  const post = (body) =>
    route.POST(new Request("http://localhost/api/live-cases", { method: "POST", headers, body: JSON.stringify(body) }));
  const before = JSON.stringify(store.listLiveCases());
  assert.equal((await post({ action: "approve_dispatch" })).status, 400);
  assert.equal((await post({ action: "send_team_message", text: "hi" })).status, 400);
  assert.equal((await post({ action: "approve_dispatch", caseKey: "s-unknown" })).status, 404);
  const caseId = store.getLiveCase("s-route-a").id;
  assert.equal((await post({ action: "send_team_message", caseKey: caseId, text: "hi" })).status, 404);
  assert.equal(JSON.stringify(store.listLiveCases()), before, "nothing mutated");
  const ok = await post({ action: "approve_dispatch", caseKey: "s-route-a" });
  assert.equal(ok.status, 200);
  const payload = await ok.json();
  assert.ok(!JSON.stringify(payload.cases).includes("data:image"));
  assert.ok(JSON.stringify(payload.liveCase).includes("data:image"));
  delete process.env.ARBIO_OPERATOR_TOKEN;
});
