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

test("getClickHouseConfig ignores placeholders and disabled flag, accepts valid HTTPS config", async () => {
  const ch = await loadTsModule("lib/clickhouse.ts");

  await withEnv(
    {
      CLICKHOUSE_URL: "https://your-service.region.aws.clickhouse.cloud:8443",
      CLICKHOUSE_USER: "default",
      CLICKHOUSE_PASSWORD: "your_clickhouse_password_here",
      CLICKHOUSE_DATABASE: "default",
      CLICKHOUSE_TABLE: "chat_usability_events",
      CLICKHOUSE_ENABLED: "1",
    },
    () => {
      assert.equal(ch.getClickHouseConfig(), null);
      assert.equal(ch.isClickHouseConfigured(), false);
    }
  );

  await withEnv(
    {
      CLICKHOUSE_URL: "https://abc123.eu-central-1.aws.clickhouse.cloud:8443/",
      CLICKHOUSE_USER: "arbio_writer",
      CLICKHOUSE_PASSWORD: "secret-password",
      CLICKHOUSE_DATABASE: "analytics",
      CLICKHOUSE_TABLE: "chat_usability_events",
      CLICKHOUSE_ENABLED: "1",
    },
    () => {
      const cfg = ch.getClickHouseConfig();
      assert.ok(cfg);
      assert.equal(cfg.url, "https://abc123.eu-central-1.aws.clickhouse.cloud:8443");
      assert.equal(cfg.user, "arbio_writer");
      assert.equal(cfg.password, "secret-password");
      assert.equal(cfg.database, "analytics");
      assert.equal(cfg.table, "chat_usability_events");
    }
  );

  await withEnv(
    {
      CLICKHOUSE_URL: "https://abc123.eu-central-1.aws.clickhouse.cloud:8443",
      CLICKHOUSE_ENABLED: "0",
    },
    () => {
      assert.equal(ch.getClickHouseConfig(), null);
    }
  );

  await withEnv(
    {
      CLICKHOUSE_URL: "https://abc123.eu-central-1.aws.clickhouse.cloud:8443",
      CLICKHOUSE_TABLE: "events; DROP TABLE users",
      CLICKHOUSE_ENABLED: "1",
    },
    () => {
      assert.equal(ch.getClickHouseConfig(), null);
    }
  );
});

test("insertClickHouseRows formats JSONEachRow payload and handles HTTP failures without throwing", async () => {
  const ch = await loadTsModule("lib/clickhouse.ts");
  const config = {
    url: "https://test.clickhouse.cloud:8443",
    user: "default",
    password: "pw",
    database: "default",
    table: "chat_usability_events",
  };

  let capturedUrl = "";
  let capturedInit = null;
  const mockFetch = async (url, init) => {
    capturedUrl = String(url);
    capturedInit = init;
    return new Response("", { status: 200 });
  };

  const okRes = await ch.insertClickHouseRows(
    [
      { event_name: "chat_message_sent", session_id: "s-1" },
      { event_name: "chat_wizard_skipped", session_id: "s-1" },
    ],
    { config, fetchImpl: mockFetch }
  );

  assert.equal(okRes.ok, true);
  assert.equal(okRes.inserted, 2);
  const parsedUrl = new URL(capturedUrl);
  assert.equal(parsedUrl.searchParams.get("database"), "default");
  assert.equal(parsedUrl.searchParams.get("async_insert"), "1");
  assert.equal(parsedUrl.searchParams.get("wait_for_async_insert"), "0");
  assert.equal(parsedUrl.searchParams.get("param_db"), "default");
  assert.equal(parsedUrl.searchParams.get("param_table"), "chat_usability_events");
  assert.equal(
    parsedUrl.searchParams.get("query"),
    "INSERT INTO {db:Identifier}.{table:Identifier} FORMAT JSONEachRow"
  );
  assert.equal(capturedInit.headers["X-ClickHouse-User"], "default");
  assert.equal(capturedInit.headers["X-ClickHouse-Key"], "pw");
  const lines = String(capturedInit.body).trim().split("\n");
  assert.equal(lines.length, 2);
  assert.equal(JSON.parse(lines[0]).event_name, "chat_message_sent");

  const invalidDbRes = await ch.insertClickHouseRows(
    [{ event_name: "chat_message_sent" }],
    { config: { ...config, database: "bad;db" }, fetchImpl: mockFetch }
  );
  assert.equal(invalidDbRes.ok, false);
  assert.equal(invalidDbRes.error, "INVALID_TABLE_NAME");

  const failRes = await ch.insertClickHouseRows(
    [{ event_name: "chat_message_sent" }],
    {
      config,
      fetchImpl: async () => new Response("Unauthorized", { status: 401 }),
    }
  );
  assert.equal(failRes.ok, false);
  assert.equal(failRes.error, "HTTP_401");
  assert.equal(failRes.inserted, 0);

  const skippedRes = await ch.insertClickHouseRows(
    [{ event_name: "chat_message_sent" }],
    { config: null }
  );
  assert.equal(skippedRes.ok, true);
  assert.equal(skippedRes.skipped, true);
});

test("queryClickHouse sends readonly JSON query and returns rows", async () => {
  const ch = await loadTsModule("lib/clickhouse.ts");
  const config = {
    url: "https://test.clickhouse.cloud:8443",
    user: "default",
    password: "pw",
    database: "default",
    table: "chat_usability_events",
  };

  let capturedUrl = "";
  let capturedBody = "";
  const res = await ch.queryClickHouse("SELECT count() AS c FROM {table:Identifier};", {
    config,
    queryParams: { table: "chat_usability_events" },
    fetchImpl: async (url, init) => {
      capturedUrl = String(url);
      capturedBody = String(init.body);
      return new Response(JSON.stringify({ data: [{ c: "42" }] }), {
        status: 200,
        headers: { "Content-Type": "application/json" },
      });
    },
  });

  assert.equal(res.ok, true);
  assert.deepEqual(res.rows, [{ c: "42" }]);
  const queryUrl = new URL(capturedUrl);
  assert.equal(queryUrl.searchParams.get("readonly"), "1");
  assert.equal(queryUrl.searchParams.get("default_format"), "JSON");
  assert.equal(queryUrl.searchParams.get("param_table"), "chat_usability_events");
  assert.equal(capturedBody, "SELECT count() AS c FROM {table:Identifier}");
});

test("buildChatEventsTableDdl generates MergeTree DDL and rejects unsafe identifiers", async () => {
  const ch = await loadTsModule("lib/clickhouse.ts");
  const ddl = ch.buildChatEventsTableDdl("analytics", "chat_usability_events");
  assert.match(ddl, /CREATE TABLE IF NOT EXISTS analytics\.chat_usability_events/);
  assert.match(ddl, /ENGINE = MergeTree\(\)/);
  assert.throws(() => ch.buildChatEventsTableDdl("default", "bad;name"));
});

test("ChatAnalyticsBatchSchema and toClickHouseRow validate and normalize chat events", async () => {
  const chUrl = `data:text/javascript;base64,${Buffer.from(
    ts.transpileModule(fs.readFileSync(path.join(ROOT, "lib/clickhouse.ts"), "utf8"), {
      compilerOptions: { module: ts.ModuleKind.ESNext, target: ts.ScriptTarget.ES2022 },
    }).outputText,
    "utf8"
  ).toString("base64")}`;

  const analytics = await loadTsModule("lib/chat-analytics.ts", {
    '"@/lib/clickhouse"': JSON.stringify(chUrl),
    '"zod"': JSON.stringify(import.meta.resolve("zod")),
  });

  const valid = analytics.ChatAnalyticsBatchSchema.safeParse({
    events: [
      {
        eventName: "chat_message_sent",
        eventTime: "2026-11-29T12:00:00.123Z",
        sessionId: "s-12345678-1234-1234-1234-1234567890ab",
        channel: "arbio_guest",
        unitId: "unit-loft-31",
        inputMethod: "voice",
        messageChars: 48,
        hasImage: false,
        isMobile: true,
        viewportWidth: 390,
        metadata: { time_since_prev_turn_ms: 4200 },
      },
    ],
  });

  assert.equal(valid.success, true);
  const row = analytics.toClickHouseRow(valid.data.events[0], "client");
  assert.equal(row.event_time, "2026-11-29 12:00:00.123");
  assert.equal(row.event_source, "client");
  assert.equal(row.input_method, "voice");
  assert.equal(row.is_mobile, 1);
  assert.equal(row.has_image, 0);
  assert.equal(row.metadata, JSON.stringify({ time_since_prev_turn_ms: 4200 }));

  const invalid = analytics.ChatAnalyticsBatchSchema.safeParse({
    events: [{ eventName: "not_a_real_event" }],
  });
  assert.equal(invalid.success, false);
});
