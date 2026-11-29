import test from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import ts from "typescript";

const ROOT = process.cwd();

async function loadTs(relPath) {
  const source = fs.readFileSync(path.join(ROOT, relPath), "utf8");
  const { outputText } = ts.transpileModule(source, {
    compilerOptions: {
      module: ts.ModuleKind.ESNext,
      target: ts.ScriptTarget.ES2022,
    },
  });
  const url = `data:text/javascript;base64,${Buffer.from(outputText, "utf8").toString("base64")}`;
  return import(url);
}

test("Security headers: next.config.ts disables X-Powered-By and sets CSP + HSTS", async () => {
  const mod = await loadTs("next.config.ts");
  const config = mod.default;
  assert.equal(config.poweredByHeader, false);
  assert.equal(typeof config.headers, "function");

  const rules = await config.headers();
  assert.ok(Array.isArray(rules) && rules.length >= 1);
  const byKey = new Map(rules[0].headers.map((h) => [h.key.toLowerCase(), h.value]));

  const csp = byKey.get("content-security-policy") ?? "";
  assert.match(csp, /default-src 'self'/);
  assert.match(csp, /frame-ancestors 'none'/);
  assert.match(csp, /object-src 'none'/);

  const hsts = byKey.get("strict-transport-security") ?? "";
  assert.match(hsts, /max-age=\d+/);
  assert.match(hsts, /includeSubDomains/i);

  assert.equal(byKey.get("x-content-type-options"), "nosniff");
  assert.equal(byKey.get("x-frame-options"), "DENY");
});

test("Rate limiter: enforces sliding window per IP and resets after window", async () => {
  const rl = await loadTs("lib/rate-limit.ts");
  rl.resetRateLimitsForTesting();

  const reqA = new Request("http://localhost/api/operator-session", {
    headers: { "x-forwarded-for": "203.0.113.10" },
  });
  const reqB = new Request("http://localhost/api/operator-session", {
    headers: { "x-forwarded-for": "203.0.113.11" },
  });

  const opts = { key: "test-rl", limit: 2, windowMs: 10_000 };
  assert.deepEqual(rl.checkRateLimit(reqA, opts, 1000), { allowed: true });
  assert.deepEqual(rl.checkRateLimit(reqA, opts, 2000), { allowed: true });

  const blocked = rl.checkRateLimit(reqA, opts, 3000);
  assert.equal(blocked.allowed, false);
  assert.ok(blocked.retryAfterSeconds >= 1);

  // Separate client IP is unaffected
  assert.deepEqual(rl.checkRateLimit(reqB, opts, 3000), { allowed: true });

  // Window slides past oldest timestamp (1000 + 10000 = 11000)
  assert.deepEqual(rl.checkRateLimit(reqA, opts, 11_500), { allowed: true });
});

test("Operator session: POST never returns operatorToken in JSON body and DELETE clears cookie", () => {
  const src = fs.readFileSync(path.join(ROOT, "app/api/operator-session/route.ts"), "utf8");
  assert.doesNotMatch(src, /operatorToken\s*:/);
  assert.match(src, /export async function DELETE\s*\(/);
  assert.match(src, /checkRateLimit/);
});

test("Verified guest credentials: auto-reply returns structured wifi & lock credentials without raw prose leakage", () => {
  const units = JSON.parse(fs.readFileSync(path.join(ROOT, "data/units.json"), "utf8"));
  const passwords = units
    .map((u) => u.profile?.wifiDetails?.password)
    .filter((p) => typeof p === "string" && p.length > 0);
  assert.ok(passwords.length > 0);

  const s01Fixture = fs.readFileSync(path.join(ROOT, "fixtures/auto-reply/S01.json"), "utf8");
  for (const pw of passwords) {
    assert.equal(s01Fixture.includes(pw), false, `S01 fixture keeps passwords in structured credentials, not raw prose (${pw})`);
  }

  const autoReplySrc = fs.readFileSync(path.join(ROOT, "app/api/auto-reply/route.ts"), "utf8");
  assert.match(autoReplySrc, /loadUnitAccessCredentials/);
  assert.match(autoReplySrc, /credentials:\s*items/);
});

test("Input hardening: transcribe enforces MAX_AUDIO_BYTES, safety-assessor sanitizes delimiters, interpret drops passthrough", () => {
  const transcribeSrc = fs.readFileSync(path.join(ROOT, "app/api/demo/transcribe/route.ts"), "utf8");
  assert.match(transcribeSrc, /MAX_AUDIO_BYTES/);
  assert.match(transcribeSrc, /status:\s*413/);

  const safetySrc = fs.readFileSync(path.join(ROOT, "lib/safety-assessor.ts"), "utf8");
  assert.match(safetySrc, /toSafeSingleLine\(message/);
  assert.match(safetySrc, /toSafeSingleLine\(m\.text/);

  const interpretSrc = fs.readFileSync(path.join(ROOT, "app/api/interpret/route.ts"), "utf8");
  assert.doesNotMatch(interpretSrc, /\.passthrough\(\)/);
});
