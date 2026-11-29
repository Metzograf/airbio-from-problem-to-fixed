/**
 * Lightweight ClickHouse HTTP client for chat usability analytics.
 *
 * Uses ClickHouse's native HTTP interface (`JSONEachRow` for inserts, `JSON`
 * for queries) so no extra runtime driver or persistent socket pool is needed
 * in Node or serverless deployments.
 *
 * When `CLICKHOUSE_URL` is unset (or still a placeholder), all writes become
 * silent no-ops and `isClickHouseConfigured()` returns `false`.
 */

const PLACEHOLDER_RE = /^your[_-]?|^replace[_-]?|^placeholder|^https?:\/\/your[-_.]/i;
const IDENTIFIER_RE = /^[a-zA-Z_][a-zA-Z0-9_]{0,63}$/;
const DEFAULT_TIMEOUT_MS = 4000;

export interface ClickHouseConfig {
  url: string;
  user: string;
  password: string;
  database: string;
  table: string;
}

export interface ClickHouseInsertResult {
  ok: boolean;
  skipped?: boolean;
  inserted: number;
  error?: string;
}

export interface ClickHouseQueryResult<T = Record<string, unknown>> {
  ok: boolean;
  skipped?: boolean;
  rows: T[];
  error?: string;
}

function cleanEnv(name: string): string {
  const raw = process.env[name]?.trim() ?? "";
  if (!raw || PLACEHOLDER_RE.test(raw)) return "";
  return raw;
}

export function isValidClickHouseIdentifier(value: string): boolean {
  return IDENTIFIER_RE.test(value);
}

/**
 * Returns the active ClickHouse configuration from environment variables,
 * or `null` when ClickHouse is disabled or not configured.
 */
export function getClickHouseConfig(): ClickHouseConfig | null {
  const enabledFlag = process.env.CLICKHOUSE_ENABLED?.trim().toLowerCase();
  if (enabledFlag === "0" || enabledFlag === "false" || enabledFlag === "off") {
    return null;
  }

  const rawUrl = cleanEnv("CLICKHOUSE_URL");
  if (!rawUrl) return null;

  let normalizedUrl: string;
  try {
    const parsed = new URL(rawUrl);
    if (parsed.protocol !== "http:" && parsed.protocol !== "https:") {
      return null;
    }
    normalizedUrl = parsed.origin + parsed.pathname.replace(/\/+$/, "");
  } catch {
    return null;
  }

  const database = cleanEnv("CLICKHOUSE_DATABASE") || "default";
  const table = cleanEnv("CLICKHOUSE_TABLE") || "chat_usability_events";
  if (!isValidClickHouseIdentifier(database) || !isValidClickHouseIdentifier(table)) {
    return null;
  }

  return {
    url: normalizedUrl,
    user: cleanEnv("CLICKHOUSE_USER") || "default",
    password: cleanEnv("CLICKHOUSE_PASSWORD"),
    database,
    table,
  };
}

export function isClickHouseConfigured(): boolean {
  return getClickHouseConfig() !== null;
}

function buildAuthHeaders(config: ClickHouseConfig): Record<string, string> {
  const headers: Record<string, string> = {
    "X-ClickHouse-User": config.user,
  };
  if (config.password) {
    headers["X-ClickHouse-Key"] = config.password;
  }
  return headers;
}

/**
 * Inserts one or more rows into the configured ClickHouse table using
 * `FORMAT JSONEachRow` with `async_insert=1`. Never throws: network or
 * ClickHouse errors are logged and returned so analytics never break chat UX.
 */
export async function insertClickHouseRows(
  rows: Record<string, unknown>[],
  options?: {
    table?: string;
    config?: ClickHouseConfig | null;
    fetchImpl?: typeof fetch;
    timeoutMs?: number;
  }
): Promise<ClickHouseInsertResult> {
  if (rows.length === 0) {
    return { ok: true, skipped: true, inserted: 0 };
  }

  const config = options?.config !== undefined ? options.config : getClickHouseConfig();
  if (!config) {
    return { ok: true, skipped: true, inserted: 0 };
  }

  const targetTable = options?.table ?? config.table;
  if (!isValidClickHouseIdentifier(config.database) || !isValidClickHouseIdentifier(targetTable)) {
    return { ok: false, inserted: 0, error: "INVALID_TABLE_NAME" };
  }

  const endpoint = new URL(config.url + "/");
  endpoint.searchParams.set("database", config.database);
  endpoint.searchParams.set("async_insert", "1");
  endpoint.searchParams.set("wait_for_async_insert", "0");
  endpoint.searchParams.set("param_db", config.database);
  endpoint.searchParams.set("param_table", targetTable);
  endpoint.searchParams.set(
    "query",
    "INSERT INTO {db:Identifier}.{table:Identifier} FORMAT JSONEachRow"
  );

  const body = rows.map((row) => JSON.stringify(row)).join("\n") + "\n";
  const fetchFn = options?.fetchImpl ?? fetch;
  const timeoutMs = options?.timeoutMs ?? DEFAULT_TIMEOUT_MS;

  try {
    const res = await fetchFn(endpoint.toString(), {
      method: "POST",
      headers: {
        ...buildAuthHeaders(config),
        "Content-Type": "application/x-ndjson; charset=utf-8",
      },
      body,
      signal: AbortSignal.timeout(timeoutMs),
    });

    if (!res.ok) {
      const detail = (await res.text().catch(() => "")).slice(0, 300);
      console.error(`[clickhouse] insert failed (${res.status}): ${detail}`);
      return {
        ok: false,
        inserted: 0,
        error: `HTTP_${res.status}`,
      };
    }

    return { ok: true, inserted: rows.length };
  } catch (err) {
    const message = err instanceof Error ? err.message : String(err);
    console.error(`[clickhouse] insert error: ${message}`);
    return { ok: false, inserted: 0, error: message };
  }
}

/**
 * Executes a read-only SELECT query against ClickHouse using `FORMAT JSON`.
 */
export async function queryClickHouse<T = Record<string, unknown>>(
  sql: string,
  options?: {
    config?: ClickHouseConfig | null;
    fetchImpl?: typeof fetch;
    timeoutMs?: number;
    queryParams?: Record<string, string | number>;
  }
): Promise<ClickHouseQueryResult<T>> {
  const config = options?.config !== undefined ? options.config : getClickHouseConfig();
  if (!config) {
    return { ok: true, skipped: true, rows: [] };
  }

  if (!isValidClickHouseIdentifier(config.database)) {
    return { ok: false, rows: [], error: "INVALID_DATABASE_NAME" };
  }

  const trimmed = sql.trim().replace(/;+\s*$/, "");

  const endpoint = new URL(config.url + "/");
  endpoint.searchParams.set("database", config.database);
  endpoint.searchParams.set("readonly", "1");
  endpoint.searchParams.set("default_format", "JSON");

  if (options?.queryParams) {
    for (const [key, value] of Object.entries(options.queryParams)) {
      if (!isValidClickHouseIdentifier(key)) {
        return { ok: false, rows: [], error: "INVALID_QUERY_PARAM" };
      }
      endpoint.searchParams.set(`param_${key}`, String(value));
    }
  }

  const fetchFn = options?.fetchImpl ?? fetch;
  const timeoutMs = options?.timeoutMs ?? DEFAULT_TIMEOUT_MS;

  try {
    const res = await fetchFn(endpoint.toString(), {
      method: "POST",
      headers: {
        ...buildAuthHeaders(config),
        "Content-Type": "text/plain; charset=utf-8",
      },
      body: trimmed,
      signal: AbortSignal.timeout(timeoutMs),
    });

    if (!res.ok) {
      const detail = (await res.text().catch(() => "")).slice(0, 300);
      console.error(`[clickhouse] query failed (${res.status}): ${detail}`);
      return { ok: false, rows: [], error: `HTTP_${res.status}` };
    }

    const payload = (await res.json()) as { data?: T[] };
    return {
      ok: true,
      rows: Array.isArray(payload.data) ? payload.data : [],
    };
  } catch (err) {
    const message = err instanceof Error ? err.message : String(err);
    console.error(`[clickhouse] query error: ${message}`);
    return { ok: false, rows: [], error: message };
  }
}

const CHAT_EVENTS_TABLE_DDL_TEMPLATE = [
  "CREATE TABLE IF NOT EXISTS __DATABASE__.__TABLE__ (",
  "  event_id String,",
  "  event_time DateTime64(3, 'UTC'),",
  "  event_name LowCardinality(String),",
  "  event_source LowCardinality(String),",
  "  session_id String,",
  "  channel LowCardinality(String),",
  "  unit_id LowCardinality(String),",
  "  language LowCardinality(String),",
  "  input_method LowCardinality(String),",
  "  provider LowCardinality(String),",
  "  turn_index UInt16,",
  "  latency_ms UInt32,",
  "  message_chars UInt32,",
  "  reply_chars UInt32,",
  "  has_image UInt8,",
  "  handover UInt8,",
  "  safety UInt8,",
  "  has_wizard UInt8,",
  "  follow_up_count UInt8,",
  "  has_credentials UInt8,",
  "  status_code UInt16,",
  "  wizard_id LowCardinality(String),",
  "  wizard_step LowCardinality(String),",
  "  error_code LowCardinality(String),",
  "  viewport_width UInt16,",
  "  is_mobile UInt8,",
  "  metadata String",
  ") ENGINE = MergeTree()",
  "PARTITION BY toYYYYMM(event_time)",
  "ORDER BY (channel, event_name, event_time, session_id)",
  "TTL toDateTime(event_time) + INTERVAL 180 DAY",
].join("\n");

/**
 * Returns the DDL statement for the chat usability events table.
 */
export function buildChatEventsTableDdl(
  database: string = "default",
  table: string = "chat_usability_events"
): string {
  if (!isValidClickHouseIdentifier(database) || !isValidClickHouseIdentifier(table)) {
    throw new Error("Invalid ClickHouse database or table identifier.");
  }

  return CHAT_EVENTS_TABLE_DDL_TEMPLATE.replace("__DATABASE__", database).replace(
    "__TABLE__",
    table
  );
}
