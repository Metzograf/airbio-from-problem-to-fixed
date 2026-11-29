#!/usr/bin/env node
/**
 * Acceptance check for live plans made by the model (lib/live-plan.ts).
 *
 * For every apartment and every common request it opens a live session the
 * way a guest does (stay view -> Support, `/guest?unit=`), sends the request
 * to the chat, waits for the model plan and checks that the plan cites the
 * HOW_WE_WORK section that fits, with every source verified. The rule-based
 * fallback is covered offline by tests/live-plan-generality.test.mjs.
 *
 * Needs a running server with a Gemini key:
 *   node scripts/eval-live-plans.mjs [--base http://localhost:3000]
 * Operator access: ARBIO_OPERATOR_TOKEN if the server has one (development
 * servers without a token accept any value).
 */
import fs from "node:fs";
import path from "node:path";

const args = process.argv.slice(2);
const baseIdx = args.indexOf("--base");
const base = baseIdx !== -1 ? args[baseIdx + 1] : "http://localhost:3000";

const units = JSON.parse(fs.readFileSync(path.join(process.cwd(), "data", "units.json"), "utf8"));

function heatingType(u) {
  const heating = `${u.profile?.technical?.heating ?? ""}`.toLowerCase();
  if (/gas boiler|gastherme/.test(heating)) return "own_boiler";
  if (/central|district|building/.test(heating)) return "building";
  return "in_flat";
}

const REQUESTS = [
  { key: "wifi", text: "The wifi is down and I have a call.", sections: () => ["8"] },
  { key: "broken", text: "The dishwasher is broken.", sections: () => ["7"] },
  { key: "locked out", text: "I am locked out, the keypad blinks red.", sections: () => ["6"] },
  { key: "late check-out", text: "Can I check out at 13:00 tomorrow? Please let me know.", sections: () => ["1"] },
  { key: "not clean", text: "The flat is not clean, the bathroom is dirty.", sections: () => ["9"] },
  { key: "double booking", text: "We arrived and there are other guests in the apartment.", sections: () => ["10"] },
  {
    key: "heating",
    text: "The heating is not working, the radiators are cold.",
    sections: (u) => (heatingType(u) === "building" ? ["11"] : ["7"]),
  },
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

async function runOne(unit, req) {
  const start = await fetch(`${base}/guest?unit=${unit.resourceId}`, { redirect: "manual" });
  const sid = (start.headers.get("location") || "").split("/guest/")[1];
  const post = (message, messages = []) =>
    fetch(`${base}/api/demo/chat`, {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({ sessionId: sid, message, messages }),
    }).then((r) => r.json());
  let reply = await post(req.text);
  if (!reply.handover) {
    // The assistant tried self-help first; the guest says it did not help.
    reply = await post("That did not help, please pass this to your team.", [
      { id: "g1", role: "user", text: req.text },
      { id: "a1", role: "assistant", text: reply.reply },
    ]);
  }
  let liveCase = null;
  for (let i = 0; i < 25; i += 1) {
    await new Promise((r) => setTimeout(r, 2000));
    const res = await fetch(`${base}/api/live-cases?scope=operator&sessionId=${sid}`, {
      headers: { cookie },
    });
    liveCase = (await res.json()).liveCase;
    if (liveCase?.planSource === "model") break;
  }
  const expected = req.sections(unit);
  const rules = (liveCase?.tickets ?? []).map((t) => t.rule);
  const cites = expected.some((s) => rules.some((r) => new RegExp(`HOW_WE_WORK ${s}(\\.|\\b)|(?:;|^)\\s*${s}\\.\\d`).test(r)));
  const ok = liveCase?.planSource === "model" && (liveCase.planCitationIssues ?? 0) === 0 && cites;
  return {
    ok,
    line: `${ok ? "PASS" : "FAIL"}  ${unit.profile.name.padEnd(26)} ${req.key.padEnd(15)} plan=${liveCase?.planSource ?? "-"} unverified=${liveCase?.planCitationIssues ?? "-"} expects ${expected.join("/")} | ${rules.join(" · ").slice(0, 160)}`,
  };
}

const jobs = units.flatMap((u) => REQUESTS.map((r) => [u, r]));
const results = [];
for (let i = 0; i < jobs.length; i += 5) {
  results.push(...(await Promise.all(jobs.slice(i, i + 5).map(([u, r]) => runOne(u, r)))));
  process.stderr.write(".");
}
process.stderr.write("\n");
for (const r of results) console.log(r.line);
const passed = results.filter((r) => r.ok).length;
console.log(`\n${passed}/${results.length} plans cite the fitting HOW_WE_WORK section with every source verified.`);
process.exitCode = passed === results.length ? 0 : 1;
