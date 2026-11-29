/**
 * Shared persistence backend for the live demo case store (`lib/live-demo-store.ts`).
 *
 * Why this exists:
 * On serverless hosts (such as Vercel), each API request can hit a different
 * warm function instance. Keeping cases only in `globalThis` causes `/company`
 * polls to alternate between instances so cases and tasks vanish and reappear.
 *
 * Backend selection (automatic, zero extra runtime dependencies):
 * 1. Upstash Redis / Vercel KV when `UPSTASH_REDIS_REST_URL` + `UPSTASH_REDIS_REST_TOKEN`
 *    (or `KV_REST_API_URL` + `KV_REST_API_TOKEN`) are configured.
 * 2. ClickHouse when `CLICKHOUSE_URL` is configured (reuses `lib/clickhouse.ts`),
 *    backed by `ReplacingMergeTree(version_ms)` tables with synchronous writes
 *    (`async_insert=0`) and `FINAL` reads so every instance sees the latest state.
 * 3. In-memory fallback (`"memory"`) when neither is configured (local dev / tests).
 */

import {
  getClickHouseConfig,
  isValidClickHouseIdentifier,
  type ClickHouseConfig,
} from "@/lib/clickhouse";

export type LiveStorePersistenceMode = "redis" | "clickhouse" | "memory";

export type PersistedIntakeChannel = "arbio_guest" | "bookingcom";

export interface PersistedCaseRecord {
  sessionId: string;
  messages: Array<{ imageDataUrl?: string }>;
}

export interface LiveSessionBinding {
  unitId?: string;
  intakeChannel?: PersistedIntakeChannel;
}

export interface RemoteLiveStoreSnapshot<TCase = PersistedCaseRecord> {
  cases: TCase[];
  bindings: Record<string, LiveSessionBinding>;
}

export interface RemoteLiveSessionSnapshot<TCase = PersistedCaseRecord> {
  liveCase: TCase | null;
  binding: LiveSessionBinding | null;
}

interface RedisRestConfig {
  url: string;
  token: string;
}

const PLACEHOLDER_RE = /^your[_-]?|^replace[_-]?|^placeholder|^https?:\/\/your[-_.]/i;
const REDIS_CASES_HASH = "arbio:live:cases";
const REDIS_BINDINGS_HASH = "arbio:live:bindings";
const CH_CASES_TABLE = "arbio_live_cases_state";
const CH_BINDINGS_TABLE = "arbio_live_session_bindings";
const DEFAULT_TIMEOUT_MS = 5000;
/** Keep individual Redis values safely below common 1 MB REST payload limits. */
const MAX_REDIS_PAYLOAD_CHARS = 850_000;

let lastVersionMs = 0;
function nextVersionMs(): number {
  const now = Date.now();
  lastVersionMs = now > lastVersionMs ? now : lastVersionMs + 1;
  return lastVersionMs;
}

function cleanEnv(name: string): string {
  const raw = process.env[name]?.trim() ?? "";
  if (!raw || PLACEHOLDER_RE.test(raw)) return "";
  return raw;
}

function getRedisRestConfig(): RedisRestConfig | null {
  const rawUrl =
    cleanEnv("UPSTASH_REDIS_REST_URL") || cleanEnv("KV_REST_API_URL");
  const token =
    cleanEnv("UPSTASH_REDIS_REST_TOKEN") || cleanEnv("KV_REST_API_TOKEN");
  if (!rawUrl || !token) return null;
  try {
    const parsed = new URL(rawUrl);
    if (parsed.protocol !== "http:" && parsed.protocol !== "https:") {
      return null;
    }
    return {
      url: parsed.origin + parsed.pathname.replace(/\/+$/, ""),
      token,
    };
  } catch {
    return null;
  }
}

export function getLiveStorePersistenceMode(): LiveStorePersistenceMode {
  const flag = process.env.ARBIO_LIVE_STORE_IN_MEMORY?.trim().toLowerCase();
  if (flag === "1" || flag === "true" || flag === "yes") {
    return "memory";
  }
  if (getRedisRestConfig()) return "redis";
  if (getClickHouseConfig()) return "clickhouse";
  return "memory";
}

function stripImagesForRemote<TCase extends PersistedCaseRecord>(
  liveCase: TCase
): TCase {
  return {
    ...liveCase,
    messages: liveCase.messages.map(({ imageDataUrl: _img, ...rest }) => rest),
  };
}

function serializeCaseForRemote<TCase extends PersistedCaseRecord>(
  liveCase: TCase,
  maxChars?: number
): string {
  const full = JSON.stringify(liveCase);
  if (maxChars && full.length > maxChars) {
    return JSON.stringify(stripImagesForRemote(liveCase));
  }
  return full;
}

function parseJsonSafe<T>(raw: unknown): T | null {
  if (typeof raw !== "string" || !raw) return null;
  try {
    return JSON.parse(raw) as T;
  } catch {
    return null;
  }
}

// ---------------------------------------------------------------------------
// Upstash Redis / Vercel KV REST backend
// ---------------------------------------------------------------------------

async function redisPipeline(
  config: RedisRestConfig,
  commands: unknown[][],
  fetchImpl: typeof fetch = fetch
): Promise<Array<{ result?: unknown; error?: string }> | null> {
  try {
    const res = await fetchImpl(`${config.url}/pipeline`, {
      method: "POST",
      headers: {
        Authorization: `Bearer ${config.token}`,
        "Content-Type": "application/json",
      },
      body: JSON.stringify(commands),
      cache: "no-store",
      signal: AbortSignal.timeout(DEFAULT_TIMEOUT_MS),
    });
    if (!res.ok) {
      console.error(`[live-store:redis] pipeline failed (${res.status})`);
      return null;
    }
    const parsed = (await res.json()) as Array<{
      result?: unknown;
      error?: string;
    }>;
    if (!Array.isArray(parsed)) return null;
    return parsed;
  } catch (err) {
    const msg = err instanceof Error ? err.message : String(err);
    console.error(`[live-store:redis] pipeline error: ${msg}`);
    return null;
  }
}

function parseRedisHashResult(raw: unknown): Record<string, string> {
  if (!raw) return {};
  if (Array.isArray(raw)) {
    const out: Record<string, string> = {};
    for (let i = 0; i + 1 < raw.length; i += 2) {
      const k = raw[i];
      const v = raw[i + 1];
      if (typeof k === "string" && typeof v === "string") {
        out[k] = v;
      }
    }
    return out;
  }
  if (typeof raw === "object") {
    const out: Record<string, string> = {};
    for (const [k, v] of Object.entries(raw as Record<string, unknown>)) {
      if (typeof v === "string") out[k] = v;
    }
    return out;
  }
  return {};
}

// ---------------------------------------------------------------------------
// ClickHouse HTTP backend (ReplacingMergeTree + synchronous writes + FINAL)
// ---------------------------------------------------------------------------

const CH_TABLES_READY_KEY = "__arbioLiveStoreChTablesReady__";

function chAuthHeaders(config: ClickHouseConfig): Record<string, string> {
  const headers: Record<string, string> = {
    "X-ClickHouse-User": config.user,
  };
  if (config.password) {
    headers["X-ClickHouse-Key"] = config.password;
  }
  return headers;
}

async function chExec(
  config: ClickHouseConfig,
  query: string,
  options?: {
    params?: Record<string, string>;
    body?: string;
    contentType?: string;
    fetchImpl?: typeof fetch;
  }
): Promise<{ ok: boolean; text: string }> {
  const endpoint = new URL(config.url + "/");
  endpoint.searchParams.set("database", config.database);
  endpoint.searchParams.set("async_insert", "0");
  if (options?.params) {
    for (const [k, v] of Object.entries(options.params)) {
      endpoint.searchParams.set(`param_${k}`, v);
    }
  }
  const hasBody = options?.body !== undefined;
  if (hasBody) {
    endpoint.searchParams.set("query", query);
  }
  const fetchFn = options?.fetchImpl ?? fetch;
  try {
    const res = await fetchFn(endpoint.toString(), {
      method: "POST",
      headers: {
        ...chAuthHeaders(config),
        "Content-Type": options?.contentType ?? "text/plain; charset=utf-8",
      },
      body: hasBody ? options.body : query,
      cache: "no-store",
      signal: AbortSignal.timeout(DEFAULT_TIMEOUT_MS),
    });
    const text = await res.text().catch(() => "");
    if (!res.ok) {
      console.error(
        `[live-store:clickhouse] query failed (${res.status}): ${text.slice(0, 240)}`
      );
      return { ok: false, text };
    }
    return { ok: true, text };
  } catch (err) {
    const msg = err instanceof Error ? err.message : String(err);
    console.error(`[live-store:clickhouse] request error: ${msg}`);
    return { ok: false, text: "" };
  }
}

async function ensureClickHouseLiveTables(
  config: ClickHouseConfig,
  fetchImpl: typeof fetch = fetch
): Promise<boolean> {
  if (
    !isValidClickHouseIdentifier(config.database) ||
    !isValidClickHouseIdentifier(CH_CASES_TABLE) ||
    !isValidClickHouseIdentifier(CH_BINDINGS_TABLE)
  ) {
    return false;
  }
  const cacheKey = `${config.url}|${config.database}`;
  const g = globalThis as Record<string, unknown>;
  const readySet =
    (g[CH_TABLES_READY_KEY] as Set<string> | undefined) ?? new Set<string>();
  g[CH_TABLES_READY_KEY] = readySet;
  if (readySet.has(cacheKey)) return true;

  const db = config.database;
  const createCases = await chExec(
    config,
    `CREATE TABLE IF NOT EXISTS ${db}.${CH_CASES_TABLE} (
      session_id String,
      payload_json String,
      deleted UInt8 DEFAULT 0,
      version_ms UInt64
    )
    ENGINE = ReplacingMergeTree(version_ms)
    ORDER BY session_id`,
    { fetchImpl }
  );
  if (!createCases.ok) return false;

  const createBindings = await chExec(
    config,
    `CREATE TABLE IF NOT EXISTS ${db}.${CH_BINDINGS_TABLE} (
      session_id String,
      unit_id String DEFAULT '',
      intake_channel String DEFAULT '',
      version_ms UInt64
    )
    ENGINE = ReplacingMergeTree(version_ms)
    ORDER BY session_id`,
    { fetchImpl }
  );
  if (!createBindings.ok) return false;

  readySet.add(cacheKey);
  return true;
}

// ---------------------------------------------------------------------------
// Public backend operations
// ---------------------------------------------------------------------------

export async function loadAllFromRemote<TCase extends PersistedCaseRecord = PersistedCaseRecord>(
  fetchImpl: typeof fetch = fetch
): Promise<RemoteLiveStoreSnapshot<TCase> | null> {
  const mode = getLiveStorePersistenceMode();
  if (mode === "memory") return null;

  if (mode === "redis") {
    const config = getRedisRestConfig();
    if (!config) return null;
    const res = await redisPipeline(
      config,
      [
        ["HGETALL", REDIS_CASES_HASH],
        ["HGETALL", REDIS_BINDINGS_HASH],
      ],
      fetchImpl
    );
    if (!res || res.length < 2 || res[0]?.error || res[1]?.error) return null;
    const rawCases = parseRedisHashResult(res[0].result);
    const rawBindings = parseRedisHashResult(res[1].result);

    const cases: TCase[] = [];
    for (const json of Object.values(rawCases)) {
      const parsed = parseJsonSafe<TCase>(json);
      if (parsed && typeof parsed.sessionId === "string") {
        cases.push(parsed);
      }
    }
    const bindings: Record<string, LiveSessionBinding> = {};
    for (const [sid, json] of Object.entries(rawBindings)) {
      const parsed = parseJsonSafe<LiveSessionBinding>(json);
      if (parsed) bindings[sid] = parsed;
    }
    return { cases, bindings };
  }

  // ClickHouse
  const config = getClickHouseConfig();
  if (!config) return null;
  if (!(await ensureClickHouseLiveTables(config, fetchImpl))) return null;

  const db = config.database;
  const [casesRes, bindingsRes] = await Promise.all([
    chExec(
      config,
      `SELECT session_id, payload_json FROM ${db}.${CH_CASES_TABLE} FINAL WHERE deleted = 0 FORMAT JSON`,
      { fetchImpl }
    ),
    chExec(
      config,
      `SELECT session_id, unit_id, intake_channel FROM ${db}.${CH_BINDINGS_TABLE} FINAL FORMAT JSON`,
      { fetchImpl }
    ),
  ]);
  if (!casesRes.ok) return null;

  const cases: TCase[] = [];
  const parsedCases = parseJsonSafe<{
    data?: Array<{ session_id?: string; payload_json?: string }>;
  }>(casesRes.text);
  for (const row of parsedCases?.data ?? []) {
    const item = parseJsonSafe<TCase>(row.payload_json);
    if (item && typeof item.sessionId === "string") {
      cases.push(item);
    }
  }

  const bindings: Record<string, LiveSessionBinding> = {};
  if (bindingsRes.ok) {
    const parsedBindings = parseJsonSafe<{
      data?: Array<{
        session_id?: string;
        unit_id?: string;
        intake_channel?: string;
      }>;
    }>(bindingsRes.text);
    for (const row of parsedBindings?.data ?? []) {
      if (!row.session_id) continue;
      const b: LiveSessionBinding = {};
      if (row.unit_id) b.unitId = row.unit_id;
      if (row.intake_channel === "arbio_guest" || row.intake_channel === "bookingcom") {
        b.intakeChannel = row.intake_channel;
      }
      if (b.unitId || b.intakeChannel) {
        bindings[row.session_id] = b;
      }
    }
  }

  return { cases, bindings };
}

export async function loadSessionFromRemote<TCase extends PersistedCaseRecord = PersistedCaseRecord>(
  sessionId: string,
  fetchImpl: typeof fetch = fetch
): Promise<RemoteLiveSessionSnapshot<TCase> | null> {
  const mode = getLiveStorePersistenceMode();
  if (mode === "memory" || !sessionId.trim()) return null;
  const sid = sessionId.trim();

  if (mode === "redis") {
    const config = getRedisRestConfig();
    if (!config) return null;
    const res = await redisPipeline(
      config,
      [
        ["HGET", REDIS_CASES_HASH, sid],
        ["HGET", REDIS_BINDINGS_HASH, sid],
      ],
      fetchImpl
    );
    if (!res || res.length < 2 || res[0]?.error || res[1]?.error) return null;
    const liveCase = parseJsonSafe<TCase>(res[0].result);
    const binding = parseJsonSafe<LiveSessionBinding>(res[1].result);
    return {
      liveCase: liveCase && liveCase.sessionId === sid ? liveCase : null,
      binding,
    };
  }

  // ClickHouse
  const config = getClickHouseConfig();
  if (!config) return null;
  if (!(await ensureClickHouseLiveTables(config, fetchImpl))) return null;

  const db = config.database;
  const [caseRes, bindingRes] = await Promise.all([
    chExec(
      config,
      `SELECT payload_json FROM ${db}.${CH_CASES_TABLE} FINAL WHERE session_id = {sid:String} AND deleted = 0 LIMIT 1 FORMAT JSON`,
      { params: { sid }, fetchImpl }
    ),
    chExec(
      config,
      `SELECT unit_id, intake_channel FROM ${db}.${CH_BINDINGS_TABLE} FINAL WHERE session_id = {sid:String} LIMIT 1 FORMAT JSON`,
      { params: { sid }, fetchImpl }
    ),
  ]);
  if (!caseRes.ok) return null;

  const parsedCase = parseJsonSafe<{ data?: Array<{ payload_json?: string }> }>(
    caseRes.text
  );
  const rowPayload = parsedCase?.data?.[0]?.payload_json;
  const liveCase = parseJsonSafe<TCase>(rowPayload);

  let binding: LiveSessionBinding | null = null;
  if (bindingRes.ok) {
    const parsedBinding = parseJsonSafe<{
      data?: Array<{ unit_id?: string; intake_channel?: string }>;
    }>(bindingRes.text);
    const bRow = parsedBinding?.data?.[0];
    if (bRow && (bRow.unit_id || bRow.intake_channel)) {
      binding = {
        ...(bRow.unit_id ? { unitId: bRow.unit_id } : {}),
        ...(bRow.intake_channel === "arbio_guest" ||
        bRow.intake_channel === "bookingcom"
          ? { intakeChannel: bRow.intake_channel }
          : {}),
      };
    }
  }

  return {
    liveCase: liveCase && liveCase.sessionId === sid ? liveCase : null,
    binding,
  };
}

export async function saveCaseToRemote<TCase extends PersistedCaseRecord>(
  liveCase: TCase,
  fetchImpl: typeof fetch = fetch
): Promise<boolean> {
  const mode = getLiveStorePersistenceMode();
  if (mode === "memory") return true;

  if (mode === "redis") {
    const config = getRedisRestConfig();
    if (!config) return false;
    const serialized = serializeCaseForRemote(liveCase, MAX_REDIS_PAYLOAD_CHARS);
    const res = await redisPipeline(
      config,
      [["HSET", REDIS_CASES_HASH, liveCase.sessionId, serialized]],
      fetchImpl
    );
    if (res && !res[0]?.error) return true;
    // Fallback without photo data if payload size rejected the first write.
    const slim = JSON.stringify(stripImagesForRemote(liveCase));
    if (slim.length < serialized.length) {
      const retry = await redisPipeline(
        config,
        [["HSET", REDIS_CASES_HASH, liveCase.sessionId, slim]],
        fetchImpl
      );
      return Boolean(retry && !retry[0]?.error);
    }
    return false;
  }

  // ClickHouse
  const config = getClickHouseConfig();
  if (!config) return false;
  if (!(await ensureClickHouseLiveTables(config, fetchImpl))) return false;

  const db = config.database;
  const serialized = serializeCaseForRemote(liveCase);
  const row = JSON.stringify({
    session_id: liveCase.sessionId,
    payload_json: serialized,
    deleted: 0,
    version_ms: nextVersionMs(),
  });
  const res = await chExec(
    config,
    `INSERT INTO ${db}.${CH_CASES_TABLE} FORMAT JSONEachRow`,
    {
      body: row + "\n",
      contentType: "application/x-ndjson; charset=utf-8",
      fetchImpl,
    }
  );
  if (res.ok) return true;

  const slim = JSON.stringify(stripImagesForRemote(liveCase));
  if (slim.length < serialized.length) {
    const retryRow = JSON.stringify({
      session_id: liveCase.sessionId,
      payload_json: slim,
      deleted: 0,
      version_ms: nextVersionMs(),
    });
    const retry = await chExec(
      config,
      `INSERT INTO ${db}.${CH_CASES_TABLE} FORMAT JSONEachRow`,
      {
        body: retryRow + "\n",
        contentType: "application/x-ndjson; charset=utf-8",
        fetchImpl,
      }
    );
    return retry.ok;
  }
  return false;
}

export async function saveBindingToRemote(
  sessionId: string,
  binding: LiveSessionBinding,
  fetchImpl: typeof fetch = fetch
): Promise<boolean> {
  const mode = getLiveStorePersistenceMode();
  if (mode === "memory" || !sessionId.trim()) return true;
  if (!binding.unitId && !binding.intakeChannel) return true;
  const sid = sessionId.trim();

  if (mode === "redis") {
    const config = getRedisRestConfig();
    if (!config) return false;
    const res = await redisPipeline(
      config,
      [["HSET", REDIS_BINDINGS_HASH, sid, JSON.stringify(binding)]],
      fetchImpl
    );
    return Boolean(res && !res[0]?.error);
  }

  // ClickHouse
  const config = getClickHouseConfig();
  if (!config) return false;
  if (!(await ensureClickHouseLiveTables(config, fetchImpl))) return false;

  const db = config.database;
  const row = JSON.stringify({
    session_id: sid,
    unit_id: binding.unitId ?? "",
    intake_channel: binding.intakeChannel ?? "",
    version_ms: nextVersionMs(),
  });
  const res = await chExec(
    config,
    `INSERT INTO ${db}.${CH_BINDINGS_TABLE} FORMAT JSONEachRow`,
    {
      body: row + "\n",
      contentType: "application/x-ndjson; charset=utf-8",
      fetchImpl,
    }
  );
  return res.ok;
}

export async function deleteCaseFromRemote(
  sessionId: string,
  fetchImpl: typeof fetch = fetch
): Promise<boolean> {
  const mode = getLiveStorePersistenceMode();
  if (mode === "memory" || !sessionId.trim()) return true;
  const sid = sessionId.trim();

  if (mode === "redis") {
    const config = getRedisRestConfig();
    if (!config) return false;
    const res = await redisPipeline(
      config,
      [
        ["HDEL", REDIS_CASES_HASH, sid],
        ["HDEL", REDIS_BINDINGS_HASH, sid],
      ],
      fetchImpl
    );
    return Boolean(res && !res[0]?.error);
  }

  // ClickHouse
  const config = getClickHouseConfig();
  if (!config) return false;
  if (!(await ensureClickHouseLiveTables(config, fetchImpl))) return false;

  const db = config.database;
  const row = JSON.stringify({
    session_id: sid,
    payload_json: "",
    deleted: 1,
    version_ms: nextVersionMs(),
  });
  const res = await chExec(
    config,
    `INSERT INTO ${db}.${CH_CASES_TABLE} FORMAT JSONEachRow`,
    {
      body: row + "\n",
      contentType: "application/x-ndjson; charset=utf-8",
      fetchImpl,
    }
  );
  return res.ok;
}

export async function clearAllCasesFromRemote(
  fetchImpl: typeof fetch = fetch
): Promise<boolean> {
  const mode = getLiveStorePersistenceMode();
  if (mode === "memory") return true;

  if (mode === "redis") {
    const config = getRedisRestConfig();
    if (!config) return false;
    const res = await redisPipeline(
      config,
      [
        ["DEL", REDIS_CASES_HASH],
        ["DEL", REDIS_BINDINGS_HASH],
      ],
      fetchImpl
    );
    return Boolean(res && !res[0]?.error);
  }

  // ClickHouse
  const config = getClickHouseConfig();
  if (!config) return false;
  if (!(await ensureClickHouseLiveTables(config, fetchImpl))) return false;

  const db = config.database;
  const [r1, r2] = await Promise.all([
    chExec(config, `TRUNCATE TABLE IF EXISTS ${db}.${CH_CASES_TABLE}`, {
      fetchImpl,
    }),
    chExec(config, `TRUNCATE TABLE IF EXISTS ${db}.${CH_BINDINGS_TABLE}`, {
      fetchImpl,
    }),
  ]);
  return r1.ok && r2.ok;
}
