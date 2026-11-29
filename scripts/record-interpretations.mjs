#!/usr/bin/env node
/**
 * Records offline interpretations for the predefined situations.
 *
 * Calls a running dev server (`npm run dev`, Gemini key set) once per case
 * with no message override, so the model sees the conversation as it stands
 * in data/ at the 10:00 snapshot. A result is written only when it came from
 * Gemini and every rule citation was verified by the server
 * (`citationIssues` empty). Review each file before committing it.
 *
 * Usage:
 *   node scripts/record-interpretations.mjs [--base http://localhost:3000] [S02 S03 ...]
 *
 * Output: fixtures/interpretations/<caseId>.json
 * S01 keeps its hand-checked fixture (fixtures/s01-interpretation.json) and is
 * skipped unless named explicitly.
 */
import fs from "node:fs";
import path from "node:path";

const args = process.argv.slice(2);
let base = "http://localhost:3000";
const baseIdx = args.indexOf("--base");
if (baseIdx !== -1) {
  base = args[baseIdx + 1];
  args.splice(baseIdx, 2);
}

const situations = JSON.parse(
  fs.readFileSync(path.join(process.cwd(), "data", "situations.json"), "utf8")
);
const allIds = (Array.isArray(situations) ? situations : situations.situations ?? [])
  .map((s) => s.id)
  .filter((id) => typeof id === "string");
const caseIds = args.length > 0 ? args : allIds.filter((id) => id !== "S01");

const outDir = path.join(process.cwd(), "fixtures", "interpretations");
fs.mkdirSync(outDir, { recursive: true });

const ATTEMPTS = 3;

let failures = 0;
for (const caseId of caseIds) {
  for (let attempt = 1; attempt <= ATTEMPTS; attempt += 1) {
    const ok = await recordOnce(caseId, attempt === ATTEMPTS);
    if (ok) break;
    if (attempt === ATTEMPTS) failures += 1;
  }
}

process.exitCode = failures > 0 ? 1 : 0;

/** One attempt. Returns true when a fixture was written. */
async function recordOnce(caseId, lastAttempt) {
  const started = Date.now();
  let payload;
  try {
    const res = await fetch(`${base}/api/interpret`, {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({ caseId }),
    });
    payload = await res.json();
  } catch (err) {
    console.error(`${caseId}: request failed (${err instanceof Error ? err.message : err})`);
    return false;
  }
  const seconds = ((Date.now() - started) / 1000).toFixed(1);
  if (payload?.available !== true || payload.source !== "gemini") {
    console.error(`${caseId}: not recorded, source ${payload?.source} (${seconds}s) ${payload?.message ?? ""}${lastAttempt ? "" : ", retrying"}`);
    return false;
  }
  if (Array.isArray(payload.citationIssues) && payload.citationIssues.length > 0) {
    console.error(`${caseId}: not recorded, ${payload.citationIssues.length} unverified citation(s) (${seconds}s)${lastAttempt ? "" : ", retrying"}`);
    return false;
  }
  const file = path.join(outDir, `${caseId}.json`);
  fs.writeFileSync(file, `${JSON.stringify(payload.interpretation, null, 2)}\n`);
  console.log(`${caseId}: recorded from ${payload.model} in ${seconds}s -> ${path.relative(process.cwd(), file)}`);
  return true;
}
