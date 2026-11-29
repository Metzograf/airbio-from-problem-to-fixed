import fs from "node:fs";
import path from "node:path";

/**
 * Initializes the ClickHouse `chat_usability_events` table using the
 * credentials configured in `.env.local` (or process.env).
 *
 * Usage: `npm run clickhouse:init`
 */

const PLACEHOLDER_RE = /^your[_-]?|^replace[_-]?|^placeholder|^https?:\/\/your[-_.]/i;
const IDENTIFIER_RE = /^[a-zA-Z_][a-zA-Z0-9_]{0,63}$/;

function loadDotEnvLocal() {
  const envPath = path.join(process.cwd(), ".env.local");
  if (!fs.existsSync(envPath)) return;
  const content = fs.readFileSync(envPath, "utf8");
  for (const rawLine of content.split(/\r?\n/)) {
    const line = rawLine.trim();
    if (!line || line.startsWith("#")) continue;
    const eq = line.indexOf("=");
    if (eq <= 0) continue;
    const key = line.slice(0, eq).trim();
    let value = line.slice(eq + 1).trim();
    if (
      (value.startsWith('"') && value.endsWith('"')) ||
      (value.startsWith("'") && value.endsWith("'"))
    ) {
      value = value.slice(1, -1);
    }
    if (!process.env[key]) {
      process.env[key] = value;
    }
  }
}

function cleanEnv(name) {
  const raw = (process.env[name] ?? "").trim();
  if (!raw || PLACEHOLDER_RE.test(raw)) return "";
  return raw;
}

async function main() {
  loadDotEnvLocal();

  const rawUrl = cleanEnv("CLICKHOUSE_URL");
  if (!rawUrl) {
    console.error(
      "Missing CLICKHOUSE_URL. Set CLICKHOUSE_URL, CLICKHOUSE_USER, and CLICKHOUSE_PASSWORD in .env.local first."
    );
    process.exit(1);
  }

  const user = cleanEnv("CLICKHOUSE_USER") || "default";
  const password = cleanEnv("CLICKHOUSE_PASSWORD");
  const database = cleanEnv("CLICKHOUSE_DATABASE") || "default";
  const table = cleanEnv("CLICKHOUSE_TABLE") || "chat_usability_events";

  if (!IDENTIFIER_RE.test(database) || !IDENTIFIER_RE.test(table)) {
    console.error("Invalid CLICKHOUSE_DATABASE or CLICKHOUSE_TABLE identifier.");
    process.exit(1);
  }

  const ddl = `CREATE TABLE IF NOT EXISTS ${database}.${table} (
  event_id String,
  event_time DateTime64(3, 'UTC'),
  event_name LowCardinality(String),
  event_source LowCardinality(String),
  session_id String,
  channel LowCardinality(String),
  unit_id LowCardinality(String),
  language LowCardinality(String),
  input_method LowCardinality(String),
  provider LowCardinality(String),
  turn_index UInt16,
  latency_ms UInt32,
  message_chars UInt32,
  reply_chars UInt32,
  has_image UInt8,
  handover UInt8,
  safety UInt8,
  has_wizard UInt8,
  follow_up_count UInt8,
  has_credentials UInt8,
  status_code UInt16,
  wizard_id LowCardinality(String),
  wizard_step LowCardinality(String),
  error_code LowCardinality(String),
  viewport_width UInt16,
  is_mobile UInt8,
  metadata String
) ENGINE = MergeTree()
PARTITION BY toYYYYMM(event_time)
ORDER BY (channel, event_name, event_time, session_id)
TTL toDateTime(event_time) + INTERVAL 180 DAY`;

  const parsed = new URL(rawUrl);
  const endpoint = new URL(parsed.origin + parsed.pathname.replace(/\/+$/, "") + "/");
  endpoint.searchParams.set("database", database);

  const headers = {
    "X-ClickHouse-User": user,
    "Content-Type": "text/plain; charset=utf-8",
  };
  if (password) {
    headers["X-ClickHouse-Key"] = password;
  }

  const res = await fetch(endpoint.toString(), {
    method: "POST",
    headers,
    body: ddl,
    signal: AbortSignal.timeout(10_000),
  });

  if (!res.ok) {
    const detail = await res.text().catch(() => "");
    console.error(`ClickHouse init failed (${res.status}): ${detail}`);
    process.exit(1);
  }

  console.log(`ClickHouse table ${database}.${table} is ready.`);
}

main().catch((err) => {
  console.error("ClickHouse init error:", err);
  process.exit(1);
});
