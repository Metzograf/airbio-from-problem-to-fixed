import test from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import ts from "typescript";

const ROOT = process.cwd();

async function loadTsModule(relPath, replacements = {}) {
  const fullPath = path.join(ROOT, relPath);
  let source = fs.readFileSync(fullPath, "utf8");
  for (const [from, to] of Object.entries(replacements)) {
    source = source.replaceAll(from, to);
  }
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

async function loadPersistenceModule() {
  const chSource = fs.readFileSync(path.join(ROOT, "lib/clickhouse.ts"), "utf8");
  const { outputText: chJs } = ts.transpileModule(chSource, {
    compilerOptions: {
      module: ts.ModuleKind.ESNext,
      target: ts.ScriptTarget.ES2022,
    },
  });
  const chUrl = `data:text/javascript;base64,${Buffer.from(chJs, "utf8").toString("base64")}`;
  return loadTsModule("lib/live-store-persistence.ts", {
    '"@/lib/clickhouse"': JSON.stringify(chUrl),
  });
}

function withEnv(overrides, fn) {
  const saved = {};
  for (const key of Object.keys(overrides)) {
    saved[key] = process.env[key];
    if (overrides[key] === undefined) {
      delete process.env[key];
    } else {
      process.env[key] = overrides[key];
    }
  }
  return Promise.resolve()
    .then(fn)
    .finally(() => {
      for (const key of Object.keys(overrides)) {
        if (saved[key] === undefined) {
          delete process.env[key];
        } else {
          process.env[key] = saved[key];
        }
      }
    });
}

const SAMPLE_CASE = {
  id: "CASE-01",
  sessionId: "sess-abc-123",
  createdAt: 1700000000000,
  lastGuestUpdateAt: 1700000000000,
  updateIntervalMin: 30,
  unitId: "unit-1",
  unitName: "Lindenhof Loft 31",
  cityName: "Berlin",
  reservationId: "RSV-1",
  guestName: "Anna Example",
  guestFirstName: "Anna",
  stayDatesLabel: "28–30 Nov",
  partySizeLabel: "2 guests",
  channelName: "airbnbOfficial",
  intakeChannel: "arbio_guest",
  patternId: "heating_cold",
  patternLabel: "Heating issue",
  severity: "high",
  scope: "unit",
  messages: [{ id: "m1", role: "user", text: "Heater is cold", timestamp: "12:00" }],
  handover: true,
  planActivated: true,
  dispatchApproved: false,
  resolved: false,
  tickets: [
    {
      id: "t-1",
      track: "repair",
      team: "Property Management",
      owner: "Sophie Wendt",
      title: "Check boiler",
      detail: "Inspect heating circuit",
      status: "queued",
      dueLabel: "TODAY",
      rule: "HOW_WE_WORK 7.2",
      guestMilestoneEffect: "Repair scheduled",
    },
  ],
  progress: null,
  pendingGuestUpdates: [],
  approvedTeamMessages: [],
  updatedAt: "2026-11-29T12:00:00.000Z",
};

test("getLiveStorePersistenceMode prioritizes redis > clickhouse > memory and honors opt-out", async () => {
  const mod = await loadPersistenceModule();

  await withEnv(
    {
      UPSTASH_REDIS_REST_URL: undefined,
      UPSTASH_REDIS_REST_TOKEN: undefined,
      KV_REST_API_URL: undefined,
      KV_REST_API_TOKEN: undefined,
      CLICKHOUSE_URL: undefined,
      ARBIO_LIVE_STORE_IN_MEMORY: undefined,
    },
    () => {
      assert.equal(mod.getLiveStorePersistenceMode(), "memory");
    }
  );

  await withEnv(
    {
      UPSTASH_REDIS_REST_URL: undefined,
      KV_REST_API_URL: undefined,
      CLICKHOUSE_URL: "https://example.clickhouse.cloud:8443",
      CLICKHOUSE_ENABLED: "1",
      ARBIO_LIVE_STORE_IN_MEMORY: undefined,
    },
    () => {
      assert.equal(mod.getLiveStorePersistenceMode(), "clickhouse");
    }
  );

  await withEnv(
    {
      KV_REST_API_URL: "https://example.upstash.io",
      KV_REST_API_TOKEN: "secret-token",
      CLICKHOUSE_URL: "https://example.clickhouse.cloud:8443",
      ARBIO_LIVE_STORE_IN_MEMORY: undefined,
    },
    () => {
      assert.equal(mod.getLiveStorePersistenceMode(), "redis");
    }
  );

  await withEnv(
    {
      KV_REST_API_URL: "https://example.upstash.io",
      KV_REST_API_TOKEN: "secret-token",
      ARBIO_LIVE_STORE_IN_MEMORY: "1",
    },
    () => {
      assert.equal(mod.getLiveStorePersistenceMode(), "memory");
    }
  );
});

test("Redis/KV backend round-trips cases, bindings, delete, and clear", async () => {
  const mod = await loadPersistenceModule();
  const hashes = new Map();

  const mockFetch = async (_url, init) => {
    const commands = JSON.parse(init.body);
    const results = commands.map((cmd) => {
      const [op, key, field, val] = cmd;
      if (op === "HSET") {
        if (!hashes.has(key)) hashes.set(key, new Map());
        hashes.get(key).set(field, val);
        return { result: 1 };
      }
      if (op === "HGET") {
        return { result: hashes.get(key)?.get(field) ?? null };
      }
      if (op === "HGETALL") {
        const flat = [];
        for (const [k, v] of hashes.get(key)?.entries() ?? []) {
          flat.push(k, v);
        }
        return { result: flat };
      }
      if (op === "HDEL") {
        hashes.get(key)?.delete(field);
        return { result: 1 };
      }
      if (op === "DEL") {
        hashes.delete(key);
        return { result: 1 };
      }
      return { error: `unsupported ${op}` };
    });
    return new Response(JSON.stringify(results), { status: 200 });
  };

  await withEnv(
    {
      UPSTASH_REDIS_REST_URL: "https://redis.example.test",
      UPSTASH_REDIS_REST_TOKEN: "tok",
      ARBIO_LIVE_STORE_IN_MEMORY: undefined,
    },
    async () => {
      assert.equal(await mod.saveCaseToRemote(SAMPLE_CASE, mockFetch), true);
      assert.equal(
        await mod.saveBindingToRemote(
          SAMPLE_CASE.sessionId,
          { unitId: "unit-1", intakeChannel: "arbio_guest" },
          mockFetch
        ),
        true
      );

      const all = await mod.loadAllFromRemote(mockFetch);
      assert.equal(all.cases.length, 1);
      assert.equal(all.cases[0].id, "CASE-01");
      assert.equal(all.cases[0].tickets.length, 1);
      assert.equal(all.bindings["sess-abc-123"].unitId, "unit-1");

      const one = await mod.loadSessionFromRemote("sess-abc-123", mockFetch);
      assert.equal(one.liveCase.sessionId, "sess-abc-123");
      assert.equal(one.binding.intakeChannel, "arbio_guest");

      assert.equal(await mod.deleteCaseFromRemote("sess-abc-123", mockFetch), true);
      const afterDelete = await mod.loadAllFromRemote(mockFetch);
      assert.equal(afterDelete.cases.length, 0);

      await mod.saveCaseToRemote(SAMPLE_CASE, mockFetch);
      assert.equal(await mod.clearAllCasesFromRemote(mockFetch), true);
      const afterClear = await mod.loadAllFromRemote(mockFetch);
      assert.equal(afterClear.cases.length, 0);
    }
  );
});

test("ClickHouse backend uses synchronous writes (async_insert=0) and FINAL reads", async () => {
  const mod = await loadPersistenceModule();
  const rows = new Map();
  const calls = [];

  const mockFetch = async (url, init) => {
    const parsed = new URL(url);
    assert.equal(parsed.searchParams.get("async_insert"), "0");
    const q = parsed.searchParams.get("query") || String(init.body || "");
    calls.push(q);

    if (q.startsWith("CREATE TABLE") || q.startsWith("TRUNCATE TABLE")) {
      if (q.startsWith("TRUNCATE TABLE")) rows.clear();
      return new Response("", { status: 200 });
    }
    if (q.startsWith("INSERT INTO") && q.includes("arbio_live_cases_state")) {
      const row = JSON.parse(String(init.body).trim());
      rows.set(row.session_id, row);
      return new Response("", { status: 200 });
    }
    if (q.startsWith("SELECT") && q.includes("arbio_live_cases_state")) {
      assert.ok(q.includes("FINAL"), "SELECT must use FINAL for ReplacingMergeTree");
      const sid = parsed.searchParams.get("param_sid");
      const data = Array.from(rows.values())
        .filter((r) => r.deleted === 0 && (!sid || r.session_id === sid))
        .map((r) => ({ session_id: r.session_id, payload_json: r.payload_json }));
      return new Response(JSON.stringify({ data }), { status: 200 });
    }
    if (q.startsWith("SELECT") && q.includes("arbio_live_session_bindings")) {
      return new Response(JSON.stringify({ data: [] }), { status: 200 });
    }
    return new Response("", { status: 200 });
  };

  await withEnv(
    {
      UPSTASH_REDIS_REST_URL: undefined,
      KV_REST_API_URL: undefined,
      CLICKHOUSE_URL: "https://ch.example.test:8443",
      CLICKHOUSE_DATABASE: "default",
      CLICKHOUSE_ENABLED: "1",
      ARBIO_LIVE_STORE_IN_MEMORY: undefined,
    },
    async () => {
      assert.equal(await mod.saveCaseToRemote(SAMPLE_CASE, mockFetch), true);
      const all = await mod.loadAllFromRemote(mockFetch);
      assert.equal(all.cases.length, 1);
      assert.equal(all.cases[0].tickets[0].title, "Check boiler");

      assert.equal(await mod.deleteCaseFromRemote(SAMPLE_CASE.sessionId, mockFetch), true);
      const afterDelete = await mod.loadAllFromRemote(mockFetch);
      assert.equal(afterDelete.cases.length, 0);
    }
  );
});
