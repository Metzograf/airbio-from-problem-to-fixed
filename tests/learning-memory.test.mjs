import test from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import ts from "typescript";

const ROOT = process.cwd();

// Build a self-contained ESM bundle in memory for TypeScript modules that import "@/lib/data"
function createTranspiledModuleCache() {
  const cache = new Map();

  function loadModuleSyncToDataUrl(relPath) {
    if (cache.has(relPath)) return cache.get(relPath);
    const fullPath = path.join(ROOT, relPath);
    let source = fs.readFileSync(fullPath, "utf8");

    // Rewrite @/lib/* imports to in-memory data URLs recursively
    source = source.replace(
      /from\s+["']@\/lib\/([a-zA-Z0-9_-]+)["']/g,
      (_match, subName) => {
        const depUrl = loadModuleSyncToDataUrl(`lib/${subName}.ts`);
        return `from "${depUrl}"`;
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

test("Learning memory: cold-start historical bootstrap resolves outdated equipment facts per unit", async () => {
  process.env.ARBIO_LEARNING_IN_MEMORY = "1";
  process.env.USE_FIXTURE = "1";
  const loadTs = createTranspiledModuleCache();
  const learning = await loadTs("lib/learning-memory.ts");

  learning.resetLearningStoreToBootstrap();

  // 1. Kanalblick Work and Stay (unt-467bd4d4d64f): FRITZ!Box 5590 Fiber replaced Vodafone Station
  const kb12 = learning.retrieveLearnedMemories({
    unitName: "Kanalblick Work and Stay",
    messageText: "The internet is down and there is no Vodafone Station here",
    onlyApproved: true,
    recordHit: true,
  });
  assert.equal(kb12.hierarchy.unitId, "unt-467bd4d4d64f");
  assert.ok(kb12.bestAutoReply, "Expected approved learned auto-reply for Kanalblick 1.2 router");
  assert.match(kb12.bestAutoReply.autoReply.replyEn, /FRITZBox 5590 Fiber/i);
  assert.equal(kb12.bestAutoReply.sourceCitation, "cleaning_and_repairs #31906841");

  // 2. Kanalblick Loft (unt-01c572fed84c): Washing machine out of order (#31730940)
  const kbLoft = learning.retrieveLearnedMemories({
    unitName: "Kanalblick Loft",
    messageText: "Does the apartment have a washing machine to wash kits?",
    onlyApproved: true,
  });
  assert.equal(kbLoft.hierarchy.unitId, "unt-01c572fed84c");
  assert.ok(kbLoft.bestAutoReply, "Expected out-of-order washing machine rule for Kanalblick Loft");
  assert.match(kbLoft.bestAutoReply.autoReply.replyEn, /out of order/i);
  assert.equal(kbLoft.bestAutoReply.autoReply.handover, true);

  // 3. Strict scope isolation: Kanalblick Loft router rule does NOT leak from Kanalblick 1.2
  const kbLoftWifi = learning.retrieveLearnedMemories({
    unitName: "Kanalblick Loft",
    messageText: "What is the wifi router?",
    onlyApproved: true,
  });
  assert.equal(kbLoftWifi.bestAutoReply, null);
});

test("Learning memory: building-level outage learned on Balcony 21 automatically serves sibling Studio 11 without leaking to Vienna", async () => {
  process.env.ARBIO_LEARNING_IN_MEMORY = "1";
  process.env.USE_FIXTURE = "1";
  const loadTs = createTranspiledModuleCache();
  const learning = await loadTs("lib/learning-memory.ts");

  learning.resetLearningStoreToBootstrap();

  // Department submits building heating update on Lindenhof Balcony 21 (Front building: bld-c4dd6b9eba2c)
  const proposed = learning.learnFromOperationalUpdate({
    caseId: "CASE-04",
    unitName: "Lindenhof Balcony 21",
    scope: "building",
    patternId: "building_utility_outage",
    guestMessagesText: "Shower is ice cold and radiators are cold too",
    internalNote:
      "Central heating maintenance in the front building extended until Monday.",
    approvedGuestReply:
      "Central heating maintenance in the front building is underway until Monday. Portable electric heaters are available.",
    autoApprove: false,
  });

  assert.ok(proposed);
  assert.equal(proposed.scopeType, "building");
  assert.equal(proposed.resourceId, "bld-c4dd6b9eba2c");
  assert.equal(proposed.status, "proposed");

  // While still proposed, it must NOT fire automatically for guests
  const beforeApproval = learning.retrieveLearnedMemories({
    unitName: "Lindenhof Studio 11",
    messageText: "It is very cold in here and the shower has no hot water",
    onlyApproved: true,
  });
  assert.equal(beforeApproval.bestAutoReply, null);

  // Operator approves the rule in 1 click
  learning.setLearnedEntryStatus(proposed.id, "approved");

  // Sibling apartment Lindenhof Studio 11 (same front building bld-c4dd6b9eba2c) immediately receives the learned rule
  const studio11Lookup = learning.retrieveLearnedMemories({
    unitName: "Lindenhof Studio 11",
    messageText: "It is very cold in here and the shower has no hot water",
    onlyApproved: true,
    recordHit: true,
  });
  assert.ok(studio11Lookup.bestAutoReply);
  assert.equal(studio11Lookup.bestAutoReply.id, proposed.id);
  assert.equal(studio11Lookup.bestAutoReply.sourceCitation, "LEARNED:CASE-04");
  assert.equal(studio11Lookup.bestAutoReply.hitCount, 1);

  // Unrelated property in Vienna (Hofgarten Family 7) NEVER receives Lindenhof building memory
  const viennaLookup = learning.retrieveLearnedMemories({
    unitName: "Hofgarten Family 7",
    messageText: "It is very cold in here and the shower has no hot water",
    onlyApproved: true,
  });
  assert.equal(viennaLookup.bestAutoReply, null);
});

test("Learning memory: human ticket edits, additions, and deletions mutate future ticket creation for the same unit", async () => {
  process.env.ARBIO_LEARNING_IN_MEMORY = "1";
  process.env.USE_FIXTURE = "1";
  const loadTs = createTranspiledModuleCache();
  const store = await loadTs("lib/live-demo-store.ts");
  const learning = await loadTs("lib/learning-memory.ts");

  learning.resetLearningStoreToBootstrap();
  store.resetLiveCases();

  // Case 1 in Lindenhof Loft 31 escalates
  const case1 = store.recordDemoChatTurn({
    sessionId: "sess-1",
    unitName: "Lindenhof Loft 31",
    userText: "We reset the boiler for F.28 and it stopped working again.",
    assistantReply:
      "Thank you for trying. I have passed this on to my colleagues, they will get back to you shortly.",
    handover: true,
    sources: ["Gastherme Vaillant ecoTEC: reset and error codes"],
  });
  assert.equal(case1.planActivated, true);

  // Human operator customizes tickets on Case 1:
  // 1) Moves heater delivery ticket to Central Ops
  const heaterTicket = case1.tickets.find((t) =>
    t.title.toLowerCase().includes("heater")
  );
  assert.ok(heaterTicket);
  store.editLiveTicket(case1.id, heaterTicket.id, {
    team: "Central Ops",
    owner: "Felix Brandt",
    dueLabel: "IN 20 MIN",
  });

  // 2) Deletes owner notification ticket
  const ownerTicket = case1.tickets.find((t) =>
    t.title.toLowerCase().includes("owner")
  );
  assert.ok(ownerTicket);
  store.deleteLiveTicket(case1.id, ownerTicket.id);

  // 3) Adds a proactive baby warmth kit ticket
  store.addLiveTicket(case1.id, {
    title: "Bring extra winter duvet for roof bedroom",
    detail: "Include extra warm blanket from Berlin storage.",
    track: "bridge",
    team: "Guest Communication",
    owner: "Lena Hartmann",
    dueLabel: "IN 25 MIN",
  });

  // Now Case 2 arrives later for Lindenhof Loft 31 with the same boiler failure!
  const case2 = store.recordDemoChatTurn({
    sessionId: "sess-2",
    unitName: "Lindenhof Loft 31",
    userText: "The boiler shows F.28 again after reset, apartment is cold.",
    assistantReply:
      "Thank you for trying. I have passed this on to my colleagues, they will get back to you shortly.",
    handover: true,
    sources: ["Gastherme Vaillant ecoTEC: reset and error codes"],
  });

  // Verify Case 2 automatically inherited all three human decisions from Case 1!
  const case2Heater = case2.tickets.find((t) =>
    t.title.toLowerCase().includes("heater")
  );
  assert.ok(case2Heater);
  assert.equal(case2Heater.team, "Central Ops");
  assert.equal(case2Heater.owner, "Felix Brandt");
  assert.equal(case2Heater.dueLabel, "IN 20 MIN");
  assert.match(case2Heater.adaptedReason ?? "", /Learned/i);

  const case2Owner = case2.tickets.find((t) =>
    t.title.toLowerCase().includes("owner")
  );
  assert.equal(
    case2Owner,
    undefined,
    "Deleted owner ticket should stay suppressed in future Loft 31 heating cases"
  );

  const case2Duvet = case2.tickets.find((t) =>
    t.title.toLowerCase().includes("winter duvet")
  );
  assert.ok(
    case2Duvet,
    "Custom sub-ticket added by human in Case 1 should auto-appear in Case 2"
  );
  assert.ok((case2.appliedLearnings ?? []).length > 0);
});

test("State machines: learned memory proposals (auto_reply_rule, ticket_pattern, asset_fact) × (approved, proposed, delete)", async () => {
  process.env.ARBIO_LEARNING_IN_MEMORY = "1";
  process.env.USE_FIXTURE = "1";
  const loadTs = createTranspiledModuleCache();
  const store = await loadTs("lib/live-demo-store.ts");
  const learning = await loadTs("lib/learning-memory.ts");

  learning.resetLearningStoreToBootstrap();
  store.resetLiveCases();

  // 1. auto_reply_rule: approved -> proposed -> delete
  const autoRule = learning.createManualLearnedFact({
    unitName: "Lindenhof Studio 11",
    scopeType: "unit",
    title: "Courtyard gate winter latch",
    summary: "Pull courtyard gate slightly inward while entering PIN.",
    replyEn: "Please pull the courtyard gate slightly inward while entering your code.",
    handover: false,
  });
  assert.equal(autoRule.status, "approved");
  assert.equal(
    learning.retrieveLearnedMemories({
      unitName: "Lindenhof Studio 11",
      messageText: "courtyard gate latch",
      onlyApproved: true,
    }).bestAutoReply?.id,
    autoRule.id
  );

  learning.setLearnedEntryStatus(autoRule.id, "proposed");
  assert.equal(
    learning.listLearnedEntries().find((e) => e.id === autoRule.id)?.status,
    "proposed"
  );
  assert.equal(
    learning.retrieveLearnedMemories({
      unitName: "Lindenhof Studio 11",
      messageText: "courtyard gate latch",
      onlyApproved: true,
    }).bestAutoReply,
    null
  );

  assert.equal(learning.deleteLearnedEntry(autoRule.id), true);
  assert.equal(
    learning.listLearnedEntries().find((e) => e.id === autoRule.id),
    undefined
  );

  // 2. ticket_pattern: approved -> proposed -> delete
  const patEntry = learning.listLearnedEntries().find((e) => e.id === "mem-boot-loft31-f28");
  assert.ok(patEntry);
  learning.setLearnedEntryStatus(patEntry.id, "approved");
  const activeApplied = learning.applyLearnedTicketPatterns({
    tickets: [
      {
        id: "t-k",
        track: "repair",
        team: "Property Management",
        owner: "Sophie Wendt",
        title: "Dispatch Haustechnik Kowalczyk",
        detail: "Original detail",
        status: "queued",
        dueLabel: "TODAY",
        rule: "HOW_WE_WORK 7.2",
        guestMilestoneEffect: "Boiler repaired",
      },
    ],
    unitId: "unt-a80ad179fd0b",
    unitName: "Lindenhof Loft 31",
    patternId: "heating_unit_failure",
    messageText: "Boiler F.28 cold",
  });
  assert.match(activeApplied.tickets[0].detail, /Learned from #31360996/);

  learning.setLearnedEntryStatus(patEntry.id, "proposed");
  const pausedApplied = learning.applyLearnedTicketPatterns({
    tickets: [
      {
        id: "t-k",
        track: "repair",
        team: "Property Management",
        owner: "Sophie Wendt",
        title: "Dispatch Haustechnik Kowalczyk",
        detail: "Original detail",
        status: "queued",
        dueLabel: "TODAY",
        rule: "HOW_WE_WORK 7.2",
        guestMilestoneEffect: "Boiler repaired",
      },
    ],
    unitId: "unt-a80ad179fd0b",
    unitName: "Lindenhof Loft 31",
    patternId: "heating_unit_failure",
    messageText: "Boiler F.28 cold",
  });
  assert.equal(pausedApplied.tickets[0].detail, "Original detail");

  assert.equal(learning.deleteLearnedEntry(patEntry.id), true);
  assert.equal(
    learning.listLearnedEntries().find((e) => e.id === patEntry.id),
    undefined
  );

  // 3. asset_fact: approved -> proposed -> delete
  const factRule = learning.createManualLearnedFact({
    unitName: "Lindenhof Garden Flat 02",
    scopeType: "unit",
    kind: "asset_fact",
    title: "Dehumidifier stored in bathroom alcove",
    summary: "Portable dehumidifier sits in the bathroom alcove.",
  });
  learning.setLearnedEntryStatus(factRule.id, "approved");
  const matchedFact = learning.retrieveLearnedMemories({
    unitName: "Lindenhof Garden Flat 02",
    messageText: "dehumidifier bathroom alcove",
    onlyApproved: true,
  });
  assert.ok(matchedFact.matched.some((e) => e.id === factRule.id));
  if (factRule.kind === "asset_fact") {
    assert.equal(matchedFact.bestAutoReply, null);
  }

  learning.setLearnedEntryStatus(factRule.id, "proposed");
  assert.equal(
    learning
      .retrieveLearnedMemories({
        unitName: "Lindenhof Garden Flat 02",
        messageText: "dehumidifier bathroom alcove",
        onlyApproved: true,
      })
      .matched.some((e) => e.id === factRule.id),
    false
  );

  assert.equal(learning.deleteLearnedEntry(factRule.id), true);
  assert.equal(
    learning.listLearnedEntries().find((e) => e.id === factRule.id),
    undefined
  );
});

test("State machines: dispatch approval, pending guest drafts (brought/internal/dismiss/schedule/resolved), and guest confirm/reopen transitions", async () => {
  process.env.ARBIO_LEARNING_IN_MEMORY = "1";
  process.env.USE_FIXTURE = "1";
  const loadTs = createTranspiledModuleCache();
  const store = await loadTs("lib/live-demo-store.ts");
  const learning = await loadTs("lib/learning-memory.ts");

  learning.resetLearningStoreToBootstrap();
  store.resetLiveCases();

  // 1. approve_dispatch keeps Guest Experience AFTER FIX CONFIRMED ticket queued while dispatching bridge/repair/comms
  const c1 = store.recordDemoChatTurn({
    sessionId: "s-sm-1",
    unitName: "Lindenhof Loft 31",
    userText: "Boiler F.28 cold again",
    assistantReply: "Handover",
    handover: true,
    sources: [],
  });
  // Add an explicit Guest Experience AFTER FIX CONFIRMED ticket before dispatch
  const withGe = store.addLiveTicket(c1.id, {
    title: "Prepare stay compensation after heating fix",
    detail: "Confirm only after guest is warm",
    track: "internal",
    team: "Guest Experience",
    owner: "Priya Menon",
    dueLabel: "AFTER FIX CONFIRMED",
  });
  // Ensure queued status before dispatch
  store.updateLiveTicketStatus(
    c1.id,
    withGe.tickets.find((t) => t.team === "Guest Experience").id,
    "queued"
  );

  const dispatched = store.approveLiveDispatch(c1.id);
  assert.equal(dispatched.dispatchApproved, true);
  assert.equal(
    dispatched.tickets.find((t) => t.id === "tkt-bridge-heater")?.status,
    "in_progress"
  );
  assert.equal(
    dispatched.tickets.find((t) => t.id === "tkt-repair-tech")?.status,
    "in_progress"
  );
  assert.equal(
    dispatched.tickets.find((t) => t.team === "Guest Experience")?.status,
    "queued",
    "AFTER FIX CONFIRMED Guest Experience ticket must remain queued on dispatch"
  );

  // 2. draft_heater_brought × approve_draft marks bridge heater ticket done
  const rBrought = store.submitLiveDepartmentReply(
    c1.id,
    "tkt-bridge-heater",
    "Brought a second portable heater to Loft 31"
  );
  const afterBrought = store.approveLiveGuestDraft(
    c1.id,
    rBrought.pendingGuestUpdates[0].id
  );
  assert.equal(
    afterBrought.tickets.find((t) => t.id === "tkt-bridge-heater")?.status,
    "done",
    "Heater reply using 'brought' must mark bridge heater ticket done"
  );
  assert.equal(afterBrought.repairedAt, undefined);

  // 3. draft_internal_done_note × approve_draft does NOT stamp repairedAt or awaitingGuestConfirmation while repair tickets are open
  const rBackupDone = store.submitLiveDepartmentReply(
    c1.id,
    "tkt-bridge-backup",
    "Backup apartment hold done until 18:00"
  );
  const afterInternalDone = store.approveLiveGuestDraft(
    c1.id,
    rBackupDone.pendingGuestUpdates[0].id,
    "We placed a warm backup apartment on hold for tonight."
  );
  assert.equal(
    afterInternalDone.repairedAt,
    undefined,
    "Internal/Plan-B done note must not mark case repaired while repair ticket is open"
  );
  assert.equal(afterInternalDone.progress.awaitingGuestConfirmation, false);

  // 4. draft_schedule_update × dismiss_draft leaves zero unapproved mem-ops rules behind
  learning.resetLearningStoreToBootstrap();
  const cDismiss = store.recordDemoChatTurn({
    sessionId: "s-sm-dismiss",
    unitName: "Lindenhof Balcony 21",
    userText: "Cold shower and radiators",
    assistantReply: "Handover",
    handover: true,
    sources: [],
  });
  const rSched = store.submitLiveDepartmentReply(
    cDismiss.id,
    cDismiss.tickets[0].id,
    "Central heating maintenance extended until Monday."
  );
  store.dismissLiveGuestDraft(cDismiss.id, rSched.pendingGuestUpdates[0].id);
  assert.equal(
    learning.listLearnedEntries().filter((e) => e.learnedFromCaseId === cDismiss.id).length,
    0,
    "Dismissing a pending guest draft must not leave an unapproved mem-ops rule behind"
  );

  // 5. draft_repair_resolved × approve_draft marks repair done and sets repairedAt + awaitingGuestConfirmation
  const rResolved = store.submitLiveDepartmentReply(
    c1.id,
    "tkt-repair-tech",
    "Boiler ignition electrode replaced and heating restored"
  );
  const afterRepairResolved = store.approveLiveGuestDraft(
    c1.id,
    rResolved.pendingGuestUpdates[0].id
  );
  assert.ok(afterRepairResolved.repairedAt);
  assert.equal(afterRepairResolved.progress.awaitingGuestConfirmation, true);

  // 6. bridge_and_repair_case × guest_confirm marks guest-visible repair AND bridge tickets done
  const cConfirm = store.recordDemoChatTurn({
    sessionId: "s-sm-confirm",
    unitName: "Lindenhof Loft 31",
    userText: "Boiler F.28 cold",
    assistantReply: "Handover",
    handover: true,
    sources: [],
  });
  store.approveLiveDispatch(cConfirm.id);
  const confirmed = store.confirmLiveGuestResolution(cConfirm.id);
  assert.equal(confirmed.resolved, true);
  assert.equal(
    confirmed.tickets.find((t) => t.track === "repair")?.status,
    "done",
    "confirmLiveGuestResolution must close open repair tickets alongside bridge tickets"
  );

  // 7. bridge_and_repair_case × guest_not_yet reopens primary repair ticket while keeping completed bridge heater done
  const reopened1 = store.reopenLiveGuestResolution(cConfirm.id);
  assert.equal(reopened1.resolved, false);
  assert.equal(
    reopened1.tickets.find((t) => t.id === "tkt-repair-tech")?.status,
    "in_progress",
    "reopenLiveGuestResolution must reopen the primary repair ticket"
  );
  assert.equal(
    reopened1.tickets.find((t) => t.id === "tkt-bridge-heater")?.status,
    "done",
    "Completed bridge heater ticket should remain done when reopening repair"
  );

  // 8. non_bridge_first_ticket_case × guest_not_yet reopens repair even when tickets[0] is internal
  const cReopen2 = store.recordDemoChatTurn({
    sessionId: "s-sm-reopen2",
    unitName: "Lindenhof Loft 31",
    userText: "Boiler F.28 cold",
    assistantReply: "Handover",
    handover: true,
    sources: [],
  });
  const internalFirst = [
    ...cReopen2.tickets.filter((t) => t.track === "internal"),
    ...cReopen2.tickets.filter((t) => t.track !== "internal"),
  ].map((t) => ({ ...t, status: "done" }));
  store.replaceLiveTickets(cReopen2.id, internalFirst);
  const reopened2 = store.reopenLiveGuestResolution(cReopen2.id);
  assert.ok(
    reopened2.tickets.some(
      (t) => (t.track === "repair" || t.track === "bridge") && t.status === "in_progress"
    ),
    "reopenLiveGuestResolution must reopen a repair/bridge ticket even when tickets[0] is internal"
  );

  // 9. non_bridge_first_ticket_case × guest_confirm marks guest-visible tickets done and closes case
  const confirmed2 = store.confirmLiveGuestResolution(cReopen2.id);
  assert.equal(confirmed2.resolved, true);
  assert.ok(confirmed2.guestConfirmedAt);
  assert.equal(confirmed2.progress.awaitingGuestConfirmation, false);
  assert.ok(
    confirmed2.tickets
      .filter((t) => !t.isPlanB && t.guestVisible !== false && (t.track === "bridge" || t.track === "repair"))
      .every((t) => t.status === "done")
  );

  // 10. Remaining draft kinds × (approve_draft, dismiss_draft) + comms approve_dispatch + 4 ticket kinds × delete_ticket
  const cFull = store.recordDemoChatTurn({
    sessionId: "s-sm-full",
    unitName: "Lindenhof Loft 31",
    userText: "Boiler F.28 cold again",
    assistantReply: "Handover",
    handover: true,
    sources: [],
  });
  store.addLiveTicket(cFull.id, {
    title: "Send proactive guest check-in message",
    detail: "Comms ticket",
    track: "comms",
    team: "Guest Communication",
    owner: "Lena Hartmann",
    dueLabel: "IN 15 MIN",
  });
  const withAllTracks = store.addLiveTicket(cFull.id, {
    title: "Post-fix stay compensation review",
    detail: "Internal GE ticket",
    track: "internal",
    team: "Guest Experience",
    owner: "Priya Menon",
    dueLabel: "AFTER FIX CONFIRMED",
  });
  const geTicket = withAllTracks.tickets.find((t) => t.team === "Guest Experience");
  store.updateLiveTicketStatus(cFull.id, geTicket.id, "queued");

  const dispFull = store.approveLiveDispatch(cFull.id);
  assert.equal(
    dispFull.tickets.find((t) => t.track === "comms")?.status,
    "in_progress",
    "comms_ticket × approve_dispatch transitions comms ticket to in_progress"
  );

  // draft_heater_delivered × approve_draft & dismiss_draft
  const dDeliv1 = store.submitLiveDepartmentReply(
    cFull.id,
    "tkt-bridge-heater",
    "Portable heater delivered to hallway"
  );
  const afterDelivApprove = store.approveLiveGuestDraft(
    cFull.id,
    dDeliv1.pendingGuestUpdates[0].id
  );
  assert.equal(
    afterDelivApprove.tickets.find((t) => t.id === "tkt-bridge-heater")?.status,
    "done"
  );
  const dDeliv2 = store.submitLiveDepartmentReply(
    cFull.id,
    "tkt-bridge-heater",
    "Second heater delivered outside door"
  );
  const afterDelivDismiss = store.dismissLiveGuestDraft(
    cFull.id,
    dDeliv2.pendingGuestUpdates[0].id
  );
  assert.equal(afterDelivDismiss.pendingGuestUpdates.length, 0);

  // draft_heater_brought × dismiss_draft
  const dBroughtDis = store.submitLiveDepartmentReply(
    cFull.id,
    "tkt-bridge-heater",
    "Brought extra heater to apartment"
  );
  assert.equal(
    store.dismissLiveGuestDraft(cFull.id, dBroughtDis.pendingGuestUpdates[0].id)
      .pendingGuestUpdates.length,
    0
  );

  // draft_schedule_update × approve_draft
  const dSchedApp = store.submitLiveDepartmentReply(
    cFull.id,
    "tkt-repair-tech",
    "Technician slot confirmed for 16:00 today"
  );
  const afterSchedApp = store.approveLiveGuestDraft(
    cFull.id,
    dSchedApp.pendingGuestUpdates[0].id
  );
  assert.equal(
    afterSchedApp.tickets.find((t) => t.id === "tkt-repair-tech")?.windowLabel,
    "Today 16:00 to 16:30"
  );

  // draft_repair_resolved × dismiss_draft & draft_internal_done_note × dismiss_draft
  const dRepDis = store.submitLiveDepartmentReply(
    cFull.id,
    "tkt-repair-tech",
    "Boiler fixed and restored"
  );
  const afterRepDis = store.dismissLiveGuestDraft(
    cFull.id,
    dRepDis.pendingGuestUpdates[0].id
  );
  assert.equal(afterRepDis.repairedAt, undefined);

  const dIntDis = store.submitLiveDepartmentReply(
    cFull.id,
    "tkt-bridge-backup",
    "Backup hold done"
  );
  const afterIntDis = store.dismissLiveGuestDraft(
    cFull.id,
    dIntDis.pendingGuestUpdates[0].id
  );
  assert.equal(afterIntDis.repairedAt, undefined);

  // delete_ticket across bridge_ticket, repair_ticket, comms_ticket, internal_after_fix_ticket
  const commsId = afterIntDis.tickets.find((t) => t.track === "comms").id;
  assert.equal(
    store.deleteLiveTicket(cFull.id, "tkt-bridge-heater").tickets.find((t) => t.id === "tkt-bridge-heater"),
    undefined
  );
  assert.equal(
    store.deleteLiveTicket(cFull.id, "tkt-repair-tech").tickets.find((t) => t.id === "tkt-repair-tech"),
    undefined
  );
  assert.equal(
    store.deleteLiveTicket(cFull.id, commsId).tickets.find((t) => t.id === commsId),
    undefined
  );
  assert.equal(
    store.deleteLiveTicket(cFull.id, geTicket.id).tickets.find((t) => t.id === geTicket.id),
    undefined
  );
});

test("Security isolation: toGuestSafeLiveCase strips internalNote/pendingGuestUpdates, edited 1-on-1 drafts stay proposed, and operator auth blocks unauthenticated requests", async () => {
  process.env.ARBIO_LEARNING_IN_MEMORY = "1";
  process.env.USE_FIXTURE = "1";
  const loadTs = createTranspiledModuleCache();
  const store = await loadTs("lib/live-demo-store.ts");
  const learning = await loadTs("lib/learning-memory.ts");
  const auth = await loadTs("lib/operator-auth.ts");

  learning.resetLearningStoreToBootstrap();
  store.resetLiveCases();

  const c = store.recordDemoChatTurn({
    sessionId: "s-sec-1",
    unitName: "Lindenhof Loft 31",
    userText: "Boiler F.28 cold",
    assistantReply: "Handover",
    handover: true,
    sources: [],
  });
  store.approveLiveDispatch(c.id);
  const withReply = store.submitLiveDepartmentReply(
    c.id,
    "tkt-repair-tech",
    "Haustechnik Kowalczyk 180 EUR weekend surcharge approved by Frau Weiss; slot 16:00."
  );

  // 1. Guest-safe projection never exposes internalNote, pendingGuestUpdates, or internal owner tickets
  const safe = store.toGuestSafeLiveCase(withReply);
  const serialized = JSON.stringify(safe);
  assert.ok(!serialized.includes("180 EUR"));
  assert.ok(!serialized.includes("Frau Weiss"));
  assert.equal("pendingGuestUpdates" in safe, false);
  assert.equal(
    safe.tickets.some((t) => t.track === "internal" || t.track === "comms"),
    false
  );

  // 2. Editing a 1-on-1 guest draft keeps distilled learning rule status='proposed' (never autoApprove=true)
  learning.resetLearningStoreToBootstrap();
  store.approveLiveGuestDraft(
    c.id,
    withReply.pendingGuestUpdates[0].id,
    "Custom tailored reply for Anna: specialist arrives between 16:00 and 16:30."
  );
  const distilled = learning
    .listLearnedEntries()
    .find((e) => e.learnedFromCaseId === c.id);
  assert.ok(distilled);
  assert.equal(
    distilled.status,
    "proposed",
    "Edited 1-on-1 guest drafts must remain proposed until explicitly approved"
  );

  // 3. Operator auth helper rejects unauthenticated & spoofed static header requests, and accepts HMAC server token
  const unauthReq = new Request("http://localhost/api/learning", {
    method: "POST",
  });
  assert.equal(auth.isAuthorizedOperatorRequest(unauthReq), false);

  const spoofedStaticHeaderReq = new Request("http://localhost/api/learning", {
    method: "POST",
    headers: { "x-arbio-operator": "1" },
  });
  assert.equal(auth.isAuthorizedOperatorRequest(spoofedStaticHeaderReq), false);

  const opReq = new Request("http://localhost/api/learning", {
    method: "POST",
    headers: { "x-arbio-operator-token": auth.issueServerOperatorToken() },
  });
  assert.equal(auth.isAuthorizedOperatorRequest(opReq), true);
});

test("Learning memory: bootstrap entries can be edited, deleted individually, cleared per unit or globally, and restored", async () => {
  process.env.ARBIO_LEARNING_IN_MEMORY = "1";
  process.env.USE_FIXTURE = "1";
  const loadTs = createTranspiledModuleCache();
  const learning = await loadTs("lib/learning-memory.ts");

  learning.resetLearningStoreToBootstrap();
  const initialCount = learning.listLearnedEntries().length;
  assert.ok(initialCount >= 4);

  // Edit content of a bootstrap rule
  const updated = learning.updateLearnedEntryContent("mem-boot-kb12-fritzbox", {
    title: "Updated FRITZBox 5590 note",
    summary: "Router is on top shelf of hallway cupboard.",
  });
  assert.ok(updated);
  assert.equal(updated.title, "Updated FRITZBox 5590 note");
  assert.equal(updated.autoReply.replyEn, "Router is on top shelf of hallway cupboard.");

  // Delete an individual bootstrap rule
  assert.equal(learning.deleteLearnedEntry("mem-boot-kb12-fritzbox"), true);
  assert.equal(learning.listLearnedEntries().length, initialCount - 1);

  // Clear rules scoped to a single unit
  const removedUnit = learning.clearLearnedEntries({ unitName: "Lindenhof Loft 31" });
  assert.ok(removedUnit >= 1);
  assert.equal(learning.listLearnedEntries({ unitName: "Lindenhof Loft 31" }).length, 0);
  assert.ok(learning.listLearnedEntries().length >= 1, "Other units keep their rules");

  // Clear all remaining rules globally
  const removedAll = learning.clearLearnedEntries();
  assert.ok(removedAll >= 1);
  assert.equal(learning.listLearnedEntries().length, 0);

  // Restore defaults brings bootstrap rules back
  learning.resetLearningStoreToBootstrap();
  assert.equal(learning.listLearnedEntries().length, initialCount);
});
