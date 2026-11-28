import test from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import ts from "typescript";

const ROOT = process.cwd();

async function loadStatusViewModule() {
  const fullPath = path.join(ROOT, "lib", "guest-status-view.ts");
  const source = fs.readFileSync(fullPath, "utf8");
  const { outputText } = ts.transpileModule(source, {
    compilerOptions: {
      module: ts.ModuleKind.ESNext,
      target: ts.ScriptTarget.ES2022,
    },
  });
  return import(
    `data:text/javascript;base64,${Buffer.from(outputText, "utf8").toString("base64")}`
  );
}

test("toGuestStatusView: covers Step 2, Step 3 on-time/late/overdue/night-shift, internal filtering, Step 4, and Step 5", async () => {
  const { toGuestStatusView } = await loadStatusViewModule();
  const baseDayMs = Date.parse("2026-11-28T14:00:00+01:00");
  const baseNightMs = Date.parse("2026-11-28T23:30:00+01:00");

  const sampleTickets = [
    {
      id: "tkt-bridge-heater",
      track: "bridge",
      team: "Property Management",
      owner: "Sophie Wendt",
      title: "Deliver portable heater",
      detail: "Deliver heater",
      status: "in_progress",
      dueLabel: "IN 25 MIN",
      dueAt: new Date(baseDayMs + 25 * 60_000).toISOString(),
      rule: "HOW_WE_WORK 11.4",
      internalNote: "180 EUR weekend surcharge",
      guestMilestoneEffect: "Heater delivered",
      guestVisible: true,
      guestText: "Portable heater",
      guestAction: "Switch on hallway heater",
    },
    {
      id: "tkt-repair-tech",
      track: "repair",
      team: "Property Management",
      owner: "Sophie Wendt",
      title: "Dispatch heating specialist",
      detail: "Boiler check",
      status: "in_progress",
      dueLabel: "TODAY 16:00",
      windowLabel: "Today 16:00 to 16:30",
      rule: "HOW_WE_WORK 7.2",
      guestMilestoneEffect: "Boiler repaired",
      guestVisible: true,
      guestText: "the boiler",
    },
    {
      id: "tkt-bridge-backup",
      track: "bridge",
      team: "Central Ops",
      owner: "Felix Brandt",
      title: "Hold comparable apartment",
      detail: "Backup flat",
      status: "queued",
      dueLabel: "PLAN B",
      rule: "HOW_WE_WORK 10.3",
      guestMilestoneEffect: "Backup held",
      guestVisible: true,
      isPlanB: true,
      planBText: "Plan B: Warm backup flat held until tonight.",
    },
    {
      id: "tkt-internal-owner",
      track: "internal",
      team: "Property Management",
      owner: "Sophie Wendt",
      title: "Notify owner Frau Weiss about 180 EUR surcharge",
      detail: "Internal owner notice",
      status: "queued",
      dueLabel: "INTERNAL",
      rule: "HOW_WE_WORK 7.3",
      guestMilestoneEffect: "Internal",
      guestVisible: false,
    },
  ];

  // Step 2: awaiting dispatch approval
  const step2 = toGuestStatusView(
    {
      createdAt: baseDayMs - 10 * 60_000,
      lastGuestUpdateAt: baseDayMs - 5 * 60_000,
      updateIntervalMin: 30,
      dispatchApproved: false,
      patternId: "heating_unit_failure",
      patternLabel: "Heating & Hot Water Recovery",
      tickets: sampleTickets,
    },
    baseDayMs
  );
  assert.equal(step2.step, 2);
  assert.equal(step2.badge.text, "Team notified");
  assert.equal(step2.actions[0].intent, "request_call");

  // Step 3 daytime on-time: internal ticket never leaks, Plan B shown
  const step3OnTime = toGuestStatusView(
    {
      createdAt: baseDayMs - 10 * 60_000,
      causeFoundAt: baseDayMs - 8 * 60_000,
      dispatchedAt: baseDayMs - 5 * 60_000,
      lastGuestUpdateAt: baseDayMs - 5 * 60_000,
      updateIntervalMin: 30,
      dispatchApproved: true,
      patternId: "heating_unit_failure",
      patternLabel: "Heating & Hot Water Recovery",
      tickets: sampleTickets,
    },
    baseDayMs
  );
  assert.equal(step3OnTime.step, 3);
  assert.equal(step3OnTime.isLate, false);
  assert.equal(step3OnTime.planB, "Plan B: Warm backup flat held until tonight.");
  assert.ok(!JSON.stringify(step3OnTime).includes("180 EUR"));
  assert.ok(!JSON.stringify(step3OnTime).includes("Frau Weiss"));

  // Step 3 late + overdue + night shift phone action
  const step3LateNight = toGuestStatusView(
    {
      createdAt: baseNightMs - 60 * 60_000,
      dispatchedAt: baseNightMs - 50 * 60_000,
      lastGuestUpdateAt: baseNightMs - 45 * 60_000,
      updateIntervalMin: 30,
      dispatchApproved: true,
      patternId: "heating_unit_failure",
      patternLabel: "Heating & Hot Water Recovery",
      tickets: sampleTickets.map((t) =>
        t.id === "tkt-bridge-heater"
          ? { ...t, dueAt: new Date(baseNightMs - 10 * 60_000).toISOString() }
          : t
      ),
    },
    baseNightMs
  );
  assert.equal(step3LateNight.isLate, true);
  assert.equal(step3LateNight.isUpdateOverdue, true);
  assert.equal(step3LateNight.badge.tone, "late");
  assert.equal(step3LateNight.actions[0].intent, "call");
  assert.equal(step3LateNight.actions[0].href, "tel:+493023125192");

  // Step 4: awaiting guest confirmation
  const step4 = toGuestStatusView(
    {
      createdAt: baseDayMs - 60 * 60_000,
      dispatchedAt: baseDayMs - 50 * 60_000,
      repairedAt: baseDayMs - 2 * 60_000,
      lastGuestUpdateAt: baseDayMs - 2 * 60_000,
      updateIntervalMin: 30,
      dispatchApproved: true,
      patternId: "heating_unit_failure",
      patternLabel: "Heating & Hot Water Recovery",
      tickets: sampleTickets,
    },
    baseDayMs
  );
  assert.equal(step4.step, 4);
  assert.equal(step4.actions[0].intent, "confirm");
  assert.equal(step4.actions[1].intent, "not_yet");

  // Step 5: confirmed by guest
  const step5 = toGuestStatusView(
    {
      createdAt: baseDayMs - 60 * 60_000,
      dispatchedAt: baseDayMs - 50 * 60_000,
      repairedAt: baseDayMs - 10 * 60_000,
      guestConfirmedAt: baseDayMs,
      lastGuestUpdateAt: baseDayMs,
      updateIntervalMin: 30,
      dispatchApproved: true,
      patternId: "heating_unit_failure",
      patternLabel: "Heating & Hot Water Recovery",
      tickets: sampleTickets,
    },
    baseDayMs
  );
  assert.equal(step5.step, 5);
  assert.equal(step5.badge.tone, "done");
  assert.equal(step5.actions.length, 0);
});
