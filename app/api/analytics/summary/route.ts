import { NextResponse } from "next/server";
import { getClickHouseConfig, queryClickHouse } from "@/lib/clickhouse";
import { isAuthorizedOperatorRequest } from "@/lib/operator-auth";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

/**
 * Operator-only usability metrics summary backed by ClickHouse.
 * GET /api/analytics/summary?days=7
 */
export async function GET(request: Request) {
  if (!isAuthorizedOperatorRequest(request)) {
    return NextResponse.json(
      { error: "Operator authorization required." },
      { status: 401 }
    );
  }

  const config = getClickHouseConfig();
  if (!config) {
    return NextResponse.json({
      configured: false,
      message:
        "ClickHouse is not configured. Set CLICKHOUSE_URL, CLICKHOUSE_USER, and CLICKHOUSE_PASSWORD in .env.local.",
    });
  }

  const url = new URL(request.url);
  const rawDays = Number(url.searchParams.get("days") ?? "7");
  const days = Number.isFinite(rawDays)
    ? Math.max(1, Math.min(90, Math.round(rawDays)))
    : 7;

  const queryParams = {
    db: config.database,
    table: config.table,
    days,
  };

  const [overviewRes, inputModesRes, frictionRes, wizardRes] = await Promise.all([
    queryClickHouse<{
      sessions: string;
      total_events: string;
      server_turns: string;
      avg_latency_ms: number;
      p95_latency_ms: number;
      handover_turns: string;
      safety_turns: string;
      resolution_confirmed: string;
      resolution_not_yet: string;
    }>(
      `SELECT
        uniqExactIf(session_id, session_id != '') AS sessions,
        count() AS total_events,
        countIf(event_name = 'chat_turn_processed') AS server_turns,
        round(avgIf(latency_ms, event_name = 'chat_turn_processed' AND latency_ms > 0), 1) AS avg_latency_ms,
        round(quantileIf(0.95)(latency_ms, event_name = 'chat_turn_processed' AND latency_ms > 0), 1) AS p95_latency_ms,
        countIf(event_name = 'chat_turn_processed' AND handover = 1) AS handover_turns,
        countIf(event_name = 'chat_turn_processed' AND safety = 1) AS safety_turns,
        countIf(event_name = 'chat_resolution_confirmed') AS resolution_confirmed,
        countIf(event_name = 'chat_resolution_not_yet') AS resolution_not_yet
      FROM {db:Identifier}.{table:Identifier}
      WHERE event_time >= now() - INTERVAL {days:UInt16} DAY`,
      { config, queryParams }
    ),
    queryClickHouse<{
      input_method: string;
      events: string;
    }>(
      `SELECT
        input_method,
        count() AS events
      FROM {db:Identifier}.{table:Identifier}
      WHERE event_time >= now() - INTERVAL {days:UInt16} DAY
        AND event_name = 'chat_message_sent'
      GROUP BY input_method
      ORDER BY events DESC`,
      { config, queryParams }
    ),
    queryClickHouse<{
      event_name: string;
      error_code: string;
      events: string;
    }>(
      `SELECT
        event_name,
        error_code,
        count() AS events
      FROM {db:Identifier}.{table:Identifier}
      WHERE event_time >= now() - INTERVAL {days:UInt16} DAY
        AND event_name IN (
          'chat_message_failed',
          'chat_message_retried',
          'chat_voice_cancelled',
          'chat_voice_error',
          'chat_photo_rejected',
          'chat_wizard_back_clicked',
          'chat_wizard_skipped',
          'chat_qa_sheet_minimized',
          'chat_handover_failed',
          'chat_turn_error'
        )
      GROUP BY event_name, error_code
      ORDER BY events DESC
      LIMIT 30`,
      { config, queryParams }
    ),
    queryClickHouse<{
      wizard_id: string;
      shown: string;
      selected: string;
      back_clicks: string;
      skipped: string;
    }>(
      `SELECT
        wizard_id,
        countIf(event_name = 'chat_wizard_shown') AS shown,
        countIf(event_name = 'chat_wizard_option_selected') AS selected,
        countIf(event_name = 'chat_wizard_back_clicked') AS back_clicks,
        countIf(event_name = 'chat_wizard_skipped') AS skipped
      FROM {db:Identifier}.{table:Identifier}
      WHERE event_time >= now() - INTERVAL {days:UInt16} DAY
        AND wizard_id != ''
      GROUP BY wizard_id
      ORDER BY shown DESC
      LIMIT 20`,
      { config, queryParams }
    ),
  ]);

  if (!overviewRes.ok) {
    return NextResponse.json(
      {
        configured: true,
        error: overviewRes.error ?? "CLICKHOUSE_QUERY_FAILED",
      },
      { status: 502 }
    );
  }

  return NextResponse.json({
    configured: true,
    windowDays: days,
    overview: overviewRes.rows[0] ?? null,
    inputMethods: inputModesRes.ok ? inputModesRes.rows : [],
    frictionSignals: frictionRes.ok ? frictionRes.rows : [],
    wizardFunnel: wizardRes.ok ? wizardRes.rows : [],
  });
}
