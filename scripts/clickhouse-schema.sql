-- ClickHouse schema for Arbio chat usability analytics.
-- Run automatically via `npm run clickhouse:init` or paste into ClickHouse Cloud SQL Console.

CREATE TABLE IF NOT EXISTS chat_usability_events (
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
TTL toDateTime(event_time) + INTERVAL 180 DAY;

-- Example usability queries you can run in ClickHouse Cloud SQL Console:
--
-- 1. Daily chat volume, handover rate & p95 response latency:
-- SELECT
--   toDate(event_time) AS day,
--   channel,
--   uniqExact(session_id) AS sessions,
--   countIf(event_name = 'chat_turn_processed') AS turns,
--   round(100.0 * countIf(event_name = 'chat_turn_processed' AND handover = 1) / nullIf(countIf(event_name = 'chat_turn_processed'), 0), 1) AS handover_pct,
--   round(quantileIf(0.95)(latency_ms, event_name = 'chat_turn_processed' AND latency_ms > 0), 0) AS p95_latency_ms
-- FROM chat_usability_events
-- WHERE event_time >= now() - INTERVAL 14 DAY
-- GROUP BY day, channel
-- ORDER BY day DESC;
--
-- 2. Top usability friction signals (retries, voice errors, wizard skips, QA sheet dismissals):
-- SELECT event_name, error_code, count() AS occurrences
-- FROM chat_usability_events
-- WHERE event_time >= now() - INTERVAL 14 DAY
--   AND event_name IN (
--     'chat_message_failed', 'chat_message_retried',
--     'chat_voice_cancelled', 'chat_voice_error',
--     'chat_photo_rejected', 'chat_wizard_back_clicked',
--     'chat_wizard_skipped', 'chat_qa_sheet_minimized'
--   )
-- GROUP BY event_name, error_code
-- ORDER BY occurrences DESC;
--
-- 3. Input modality breakdown (mobile vs desktop):
-- SELECT is_mobile, input_method, count() AS sent
-- FROM chat_usability_events
-- WHERE event_name = 'chat_message_sent'
-- GROUP BY is_mobile, input_method
-- ORDER BY sent DESC;
