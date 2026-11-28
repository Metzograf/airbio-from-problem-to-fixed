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
      // Plan B text exists but the option is not held yet (status queued).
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

  // Step 3 daytime on-time: internal ticket never leaks. Plan B is NOT shown
  // while the backup is only queued (merge decision: no "held" promise unless
  // the option is actually held and approved).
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
  assert.equal(step3OnTime.planB, undefined);
  // Confirmed window shown as given, never an ETA from dueAt.
  assert.ok(!/arrives in about|in ~\d+ min/.test(JSON.stringify(step3OnTime)));
  assert.match(step3OnTime.subline, /Repair visit confirmed: today 16:00 to 16:30/);
  // Times are Europe/Berlin regardless of the server time zone.
  assert.equal(step3OnTime.timeline[0].right, "13:50");
  assert.equal(step3OnTime.timeline[1].right, "13:52");
  // No invented comfort promises.
  assert.ok(!/warm tonight|Warmth on the way|alternative apartment is held/i.test(JSON.stringify(step3OnTime)));

  // Plan B appears only once the backup ticket is done (held) with approved text.
  const step3Held = toGuestStatusView(
    {
      createdAt: baseDayMs - 10 * 60_000,
      causeFoundAt: baseDayMs - 8 * 60_000,
      dispatchedAt: baseDayMs - 5 * 60_000,
      lastGuestUpdateAt: baseDayMs - 5 * 60_000,
      updateIntervalMin: 30,
      dispatchApproved: true,
      patternId: "heating_unit_failure",
      patternLabel: "Heating Repair Plan",
      tickets: sampleTickets.map((t) =>
        t.id === "tkt-bridge-backup"
          ? { ...t, status: "done", planBText: "Plan B: Another apartment is held for you." }
          : t
      ),
    },
    baseDayMs
  );
  assert.equal(step3Held.planB, "Plan B: Another apartment is held for you.");
  assert.ok(!JSON.stringify(step3OnTime).includes("180 EUR"));
  assert.ok(!JSON.stringify(step3OnTime).includes("Frau Weiss"));

  // Step 3 late + overdue at night. Rejected from the original test: the
  // late badge in guest copy and the tel: link to a personal staff number
  // (people.json does not mark Marek Nowak's phone as guest-facing). The
  // operator flags stay; the guest gets "Request a call" on Fri to Sun nights.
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
  assert.equal(step3LateNight.badge.tone, "active");
  assert.equal(step3LateNight.actions[0].intent, "request_call");
  assert.ok(step3LateNight.actions.every((a) => !a.href));
  assert.ok(!JSON.stringify(step3LateNight).includes("+49"));
  assert.match(step3LateNight.nightNote, /07:00/);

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

test("toGuestStatusView: night line only on Fri to Sun nights (people.json), Berlin time", async () => {
  const { toGuestStatusView } = await loadStatusViewModule();
  const input = (ms) => ({
    createdAt: ms - 10 * 60_000,
    lastGuestUpdateAt: ms - 5 * 60_000,
    updateIntervalMin: 30,
    dispatchApproved: false,
    patternLabel: "Guest Request Triage",
    tickets: [],
  });
  // Tue 01.12.2026 23:30 Berlin: no night phone that night, messages wait until 07:00.
  const tueNight = Date.parse("2026-12-01T23:30:00+01:00");
  const v1 = toGuestStatusView(input(tueNight), tueNight);
  assert.equal(v1.actions.some((a) => a.intent === "request_call"), false);
  assert.match(v1.nightNote, /answered from 07:00/);
  // Mon 30.11.2026 02:00 Berlin belongs to the Sunday night: staffed.
  const monEarly = Date.parse("2026-11-30T02:00:00+01:00");
  const v2 = toGuestStatusView(input(monEarly), monEarly);
  assert.equal(v2.actions[0].intent, "request_call");
  // Daytime: no night note.
  const day = Date.parse("2026-12-01T12:00:00+01:00");
  assert.equal(toGuestStatusView(input(day), day).nightNote, undefined);
  // 00:30 Berlin is shown as 00:30, never 24:30, whatever the server zone.
  const halfPast = Date.parse("2026-11-29T00:30:00+01:00");
  const v3 = toGuestStatusView({ ...input(halfPast), createdAt: halfPast }, halfPast);
  assert.equal(v3.timeline[0].right, "00:30");
});

test("toGuestStatusView: cause found only when the case has a cause time", async () => {
  const { toGuestStatusView } = await loadStatusViewModule();
  const ms = Date.parse("2026-11-28T14:00:00+01:00");
  const v = toGuestStatusView(
    {
      createdAt: ms - 10 * 60_000,
      dispatchedAt: ms - 5 * 60_000,
      lastGuestUpdateAt: ms - 5 * 60_000,
      updateIntervalMin: 30,
      dispatchApproved: true,
      patternLabel: "Guest Request Triage",
      tickets: [],
    },
    ms
  );
  assert.equal(v.timeline[1].state, "active");
  assert.equal(v.timeline[1].right, "BEING CHECKED");
});

test("toGuestStatusView: a next-update clock only for building emergencies by day (HOW_WE_WORK 11.4)", async () => {
  const { toGuestStatusView } = await loadStatusViewModule();
  const view = (patternId, ms) =>
    toGuestStatusView(
      {
        createdAt: ms - 60_000,
        lastGuestUpdateAt: ms - 60_000,
        updateIntervalMin: 30,
        dispatchApproved: false,
        patternId,
        patternLabel: "Plan",
        tickets: [{ id: "a", track: "repair", status: "in_progress", guestMilestoneEffect: "Repair visit being arranged" }],
      },
      ms
    );
  const day = Date.parse("2026-11-28T14:00:00+01:00");
  const heating = view("heating_unit_failure", day);
  assert.equal(heating.nextUpdateLabel, "UPDATES HERE");
  assert.ok(!/\b\d{2}:\d{2}\b/.test(heating.headline + heating.subline + heating.stickyText));
  const building = view("building_utility_outage", day);
  assert.equal(building.nextUpdateLabel, "NEXT UPDATE 14:29");
  // scratchpad/revM1/night.mjs: no "hear from us by 01:39" next to "answered from 07:00".
  const night = Date.parse("2026-11-29T01:10:00+01:00");
  for (const p of ["heating_unit_failure", "building_utility_outage"]) {
    const v = view(p, night);
    assert.equal(v.nextUpdateLabel, "UPDATES HERE");
    assert.ok(!/by \d{2}:\d{2}|in a few minutes/.test(JSON.stringify(v)));
  }
  // 22:45 + 30 min crosses 23:00: no clock either.
  assert.equal(view("building_utility_outage", Date.parse("2026-11-28T22:45:00+01:00")).nextUpdateLabel, "UPDATES HERE");
});
