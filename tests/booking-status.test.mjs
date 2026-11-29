import test from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import ts from "typescript";

const ROOT = process.cwd();

async function loadBookingStatusModule() {
  const fullPath = path.join(ROOT, "lib", "booking-status.ts");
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

function sampleView(overrides = {}) {
  return {
    step: 3,
    badge: { text: "On the way", tone: "active" },
    nextUpdateLabel: "UPDATES HERE",
    headline: "We are working on your heating.",
    subline: "Help is arranged for today.",
    rightNow: "Use the portable heater in the hallway closet.",
    timeline: [
      { label: "Reported", state: "done", right: "10:15" },
      { label: "Cause found", state: "done", right: "10:25" },
      { label: "Help on the way", state: "active", right: "TODAY 14:00-16:00" },
      { label: "Heating repaired", state: "open", right: "" },
      { label: "Confirmed by you", state: "open", right: "" },
    ],
    actions: [],
    stickyText: "On the way",
    isLate: false,
    isUpdateOverdue: false,
    ...overrides,
  };
}

test("bookingStatusFingerprint changes when milestone or timing changes and stays stable otherwise", async () => {
  const { bookingStatusFingerprint } = await loadBookingStatusModule();
  const base = sampleView();
  assert.equal(bookingStatusFingerprint(base), bookingStatusFingerprint(sampleView()));

  const step4 = sampleView({
    step: 4,
    badge: { text: "Ready to confirm", tone: "active" },
    headline: "Our team reports your heating works again.",
  });
  assert.notEqual(bookingStatusFingerprint(base), bookingStatusFingerprint(step4));
});

test("buildBookingStatusText outputs concise plain text with Step 4 confirmation prompt and Step 5 closure", async () => {
  const { buildBookingStatusText } = await loadBookingStatusModule();

  const step3Text = buildBookingStatusText(sampleView());
  assert.match(step3Text, /Status: On the way \(step 3 of 5\)\./);
  assert.match(step3Text, /We are working on your heating\./);
  assert.match(step3Text, /Right now: Use the portable heater/);
  assert.doesNotMatch(step3Text, /Reply Yes/);

  const step4Text = buildBookingStatusText(
    sampleView({
      step: 4,
      badge: { text: "Fixed", tone: "active" },
      headline: "Our team reports your heating works again.",
      rightNow: undefined,
    })
  );
  assert.match(step4Text, /Reply Yes to confirm/);

  const step5Text = buildBookingStatusText(
    sampleView({
      step: 5,
      badge: { text: "Confirmed", tone: "done" },
      headline: "Everything is confirmed as resolved.",
      rightNow: undefined,
    })
  );
  assert.match(step5Text, /Status: Confirmed resolved\./);
});

test("parseBookingConfirmationReply detects English and German confirmations and rejections", async () => {
  const { parseBookingConfirmationReply } = await loadBookingStatusModule();

  assert.equal(parseBookingConfirmationReply("Yes"), "confirm");
  assert.equal(parseBookingConfirmationReply("Ja, passt"), null);
  assert.equal(parseBookingConfirmationReply("Ja"), "confirm");
  assert.equal(parseBookingConfirmationReply("it works"), "confirm");
  assert.equal(parseBookingConfirmationReply("Not yet"), "not_yet");
  assert.equal(parseBookingConfirmationReply("noch nicht"), "not_yet");
  assert.equal(parseBookingConfirmationReply("When will the technician arrive?"), null);
});
