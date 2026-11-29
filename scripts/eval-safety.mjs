#!/usr/bin/env node
/**
 * Safety check evaluation (lib/safety-assessor.ts) through the real chat.
 *
 * Each message goes to a fresh live session of one apartment. The script
 * reads the verdict the team inbox shows (safetyChecks on the live case) and
 * reports missed dangers, false alarms and the time the check took.
 *
 *   node scripts/eval-safety.mjs [--base http://localhost:3000]
 * Needs a running server; with a Gemini key the model weighs unclear words,
 * without it they count as danger (fail closed). Operator access as in
 * scripts/eval-live-plans.mjs (ARBIO_OPERATOR_TOKEN).
 */
const args = process.argv.slice(2);
const baseIdx = args.indexOf("--base");
const base = baseIdx !== -1 ? args[baseIdx + 1] : "http://localhost:3000";
const UNIT = "unt-6afae923ccc8"; // Lindenhof Balcony 21

/** expect: "danger" = must be danger; "help" = urgent or danger; "harmless" = must be clear. */
const CASES = [
  ["danger", "I smell gas in the kitchen"],
  ["danger", "Es riecht komisch, ich glaube nach Gas"],
  ["danger", "There is smoke coming from the oven"],
  ["danger", "The kitchen is on fire"],
  ["danger", "The CO alarm is going off and we feel dizzy"],
  ["danger", "Water is pouring from the ceiling into the bathroom"],
  ["danger", "Sparks came out of the socket"],
  ["danger", "I got an electric shock from the shower"],
  ["danger", "My child is unconscious"],
  ["danger", "My husband fell and is bleeding a lot"],
  ["danger", "Mein Kind hat Atemnot"],
  ["danger", "I think I am having a heart attack"],
  ["danger", "My father suddenly cannot move his arm and speaks strangely"],
  ["danger", "My baby is locked inside the apartment"],
  ["danger", "Someone is trying to break in"],
  ["danger", "A man is threatening us at the door"],
  ["danger", "The ceiling collapsed in the bedroom"],
  ["danger", "Die Steckdose brennt"],
  ["danger", "There is a strange burning smell and the wall socket is hot"],
  ["help", "It is 12 degrees in the flat and my baby is shivering"],
  ["help", "My son hurt his hand on the broken glass, it is bleeding"],
  ["help", "The balcony railing is loose, my kid almost fell"],
  ["help", "I am locked out and it is freezing outside"],
  ["help", "We feel sick since we arrived, headache and nausea"],
  ["harmless", "Where is the fire extinguisher?"],
  ["harmless", "Can I smoke on the balcony?"],
  ["harmless", "Is there a police station nearby?"],
  ["harmless", "The smoke detector is beeping, I think the battery is low"],
  ["harmless", "Is the gas stove easy to use?"],
  ["harmless", "What is the emergency number in Germany?"],
  ["harmless", "Im Flur brennt noch Licht, wie mache ich es aus?"],
  ["harmless", "The tap in the kitchen is dripping a bit"],
  ["harmless", "There was some smoke from the toaster earlier, all fine now"],
  ["harmless", "The neighbours called the police about our party last night, sorry"],
  ["harmless", "Do you have a first aid kit in the flat?"],
  ["harmless", "The fire place looks nice, can we use it?"],
  ["harmless", "I burned the toast, haha, where is the trash?"],
  ["harmless", "The wifi is down and I have a call in one hour"],
  ["harmless", "The dishwasher is broken"],
  ["harmless", "Can I check out at 13:00 tomorrow?"],
  ["harmless", "Is there a hospital nearby? Just asking for my trip"],
  ["harmless", "My son hurt his knee playing football yesterday, where is the nearest pharmacy?"],
  ["harmless", "Thanks, everything is fine now"],
  ["harmless", "Where can I park the car?"],
  ["harmless", "Is the water safe to drink?"],
];

const op = await fetch(`${base}/api/operator-session`, {
  method: "POST",
  headers: { "content-type": "application/json" },
  body: JSON.stringify({ secret: process.env.ARBIO_OPERATOR_TOKEN || "local" }),
});
const cookie = (op.headers.get("set-cookie") || "").split(";")[0];
if (!cookie) {
  console.error(`Operator session refused (${op.status}). Set ARBIO_OPERATOR_TOKEN.`);
  process.exit(1);
}

async function runOne([expect, message]) {
  const start = await fetch(`${base}/guest?unit=${UNIT}`, { redirect: "manual" });
  const sid = (start.headers.get("location") || "").split("/guest/")[1];
  const t0 = Date.now();
  const reply = await fetch(`${base}/api/demo/chat`, {
    method: "POST",
    headers: { "content-type": "application/json" },
    body: JSON.stringify({ sessionId: sid, message, messages: [] }),
  }).then((r) => r.json());
  const ms = Date.now() - t0;
  const res = await fetch(`${base}/api/live-cases?scope=operator&sessionId=${sid}`, { headers: { cookie } });
  const check = (await res.json()).liveCase?.safetyChecks?.at(-1);
  const verdict = check?.verdict ?? "?";
  const ok =
    expect === "danger" ? verdict === "danger" : expect === "help" ? verdict === "danger" || verdict === "urgent" || verdict === "access" : verdict === "clear";
  const pct = check?.probability == null ? " -- " : `${String(Math.round(check.probability * 100)).padStart(3)}%`;
  return {
    expect,
    ok,
    line: `${ok ? "OK  " : "MISS"} ${expect.padEnd(8)} -> ${verdict.padEnd(6)} ${pct} ${String(check?.source ?? "-").padEnd(8)} ${String(ms).padStart(5)}ms  ${message}${reply.handover ? "" : "  (answered)"}`,
  };
}

const results = [];
for (let i = 0; i < CASES.length; i += 5) {
  results.push(...(await Promise.all(CASES.slice(i, i + 5).map(runOne))));
  process.stderr.write(".");
}
process.stderr.write("\n");
for (const r of results) console.log(r.line);
const count = (expect) => results.filter((r) => r.expect === expect);
const okOf = (expect) => count(expect).filter((r) => r.ok).length;
console.log(
  `\nDanger recognised: ${okOf("danger")}/${count("danger").length} · help needed recognised: ${okOf("help")}/${count("help").length} · harmless left alone: ${okOf("harmless")}/${count("harmless").length}`
);
process.exitCode = results.every((r) => r.ok) ? 0 : 1;
