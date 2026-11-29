import crypto from "node:crypto";
import { z } from "zod";
import { insertClickHouseRows, type ClickHouseInsertResult } from "@/lib/clickhouse";

/**
 * Typed chat usability analytics events stored in ClickHouse.
 *
 * Privacy rule: never store raw guest message bodies, access codes,
 * passwords, or image data URLs. Store only structural usability metrics
 * (counts, timings, input modalities, friction signals, outcomes).
 */

export const CHAT_EVENT_NAMES = [
  // Session & navigation
  "chat_session_opened",
  "chat_new_request_clicked",
  "chat_history_opened",
  "chat_history_switched",
  "chat_history_deleted",
  // Messaging & input modalities
  "chat_starter_clicked",
  "chat_message_sent",
  "chat_message_failed",
  "chat_message_retried",
  // Voice input usability
  "chat_voice_started",
  "chat_voice_completed",
  "chat_voice_cancelled",
  "chat_voice_error",
  // Photo attachment usability
  "chat_photo_attached",
  "chat_photo_rejected",
  // Guided wizard & diagnostic Q&A usability
  "chat_wizard_shown",
  "chat_wizard_option_selected",
  "chat_wizard_back_clicked",
  "chat_wizard_skipped",
  "chat_qa_sheet_shown",
  "chat_qa_sheet_minimized",
  "chat_qa_sheet_expanded",
  "chat_qa_sheet_submitted",
  // Escalation & resolution outcomes
  "chat_handover_prompt_shown",
  "chat_handover_confirmed",
  "chat_handover_failed",
  "chat_resolution_confirmed",
  "chat_resolution_not_yet",
  // Server-side chat turn telemetry
  "chat_turn_processed",
  "chat_turn_error",
] as const;

export type ChatEventName = (typeof CHAT_EVENT_NAMES)[number];

export const CHAT_CHANNELS = [
  "arbio_guest",
  "bookingcom",
  "guest_simulator",
  "unknown",
] as const;

export type ChatChannel = (typeof CHAT_CHANNELS)[number];

export const CHAT_INPUT_METHODS = [
  "text",
  "voice",
  "photo",
  "text_photo",
  "starter",
  "wizard_option",
  "qa_sheet",
  "quick_prompt",
  "retry",
  "none",
] as const;

export type ChatInputMethod = (typeof CHAT_INPUT_METHODS)[number];

const MetadataValueSchema = z.union([z.string().max(120), z.number(), z.boolean(), z.null()]);

export const ChatAnalyticsEventInputSchema = z.object({
  eventId: z.string().max(64).optional(),
  eventTime: z.string().max(40).optional(),
  eventName: z.enum(CHAT_EVENT_NAMES),
  sessionId: z.string().max(80).default(""),
  channel: z.enum(CHAT_CHANNELS).default("arbio_guest"),
  unitId: z.string().max(80).default(""),
  language: z.enum(["en", "de", "unknown"]).default("unknown"),
  inputMethod: z.enum(CHAT_INPUT_METHODS).default("none"),
  provider: z.string().max(40).default(""),
  turnIndex: z.number().int().min(0).max(5000).default(0),
  latencyMs: z.number().int().min(0).max(600_000).default(0),
  messageChars: z.number().int().min(0).max(50_000).default(0),
  replyChars: z.number().int().min(0).max(50_000).default(0),
  hasImage: z.boolean().default(false),
  handover: z.boolean().default(false),
  safety: z.boolean().default(false),
  hasWizard: z.boolean().default(false),
  followUpCount: z.number().int().min(0).max(20).default(0),
  hasCredentials: z.boolean().default(false),
  statusCode: z.number().int().min(0).max(599).default(0),
  wizardId: z.string().max(64).default(""),
  wizardStep: z.string().max(64).default(""),
  errorCode: z.string().max(64).default(""),
  viewportWidth: z.number().int().min(0).max(10_000).default(0),
  isMobile: z.boolean().default(false),
  metadata: z.record(z.string().max(40), MetadataValueSchema).optional(),
});

export type ChatAnalyticsEventInput = z.input<typeof ChatAnalyticsEventInputSchema>;
export type ParsedChatAnalyticsEvent = z.output<typeof ChatAnalyticsEventInputSchema>;

export const ChatAnalyticsBatchSchema = z.object({
  events: z.array(ChatAnalyticsEventInputSchema).min(1).max(50),
});

export interface ClickHouseChatEventRow {
  event_id: string;
  event_time: string;
  event_name: ChatEventName;
  event_source: "client" | "server";
  session_id: string;
  channel: ChatChannel;
  unit_id: string;
  language: string;
  input_method: ChatInputMethod;
  provider: string;
  turn_index: number;
  latency_ms: number;
  message_chars: number;
  reply_chars: number;
  has_image: number;
  handover: number;
  safety: number;
  has_wizard: number;
  follow_up_count: number;
  has_credentials: number;
  status_code: number;
  wizard_id: string;
  wizard_step: string;
  error_code: string;
  viewport_width: number;
  is_mobile: number;
  metadata: string;
}

/**
 * Formats a Date into ClickHouse DateTime64(3, 'UTC') compatible format:
 * `YYYY-MM-DD HH:MM:SS.mmm`
 */
export function formatClickHouseTimestamp(isoOrDate?: string | Date): string {
  let d: Date;
  if (isoOrDate instanceof Date) {
    d = Number.isNaN(isoOrDate.getTime()) ? new Date() : isoOrDate;
  } else if (typeof isoOrDate === "string" && isoOrDate.trim()) {
    const parsed = new Date(isoOrDate);
    d = Number.isNaN(parsed.getTime()) ? new Date() : parsed;
  } else {
    d = new Date();
  }
  return d.toISOString().replace("T", " ").replace("Z", "");
}

function serializeMetadata(
  metadata?: Record<string, string | number | boolean | null>
): string {
  if (!metadata) return "{}";
  const entries = Object.entries(metadata).slice(0, 16);
  const bounded: Record<string, string | number | boolean | null> = {};
  for (const [k, v] of entries) {
    bounded[k.slice(0, 40)] = typeof v === "string" ? v.slice(0, 120) : v;
  }
  const raw = JSON.stringify(bounded);
  return raw.length <= 1024 ? raw : "{}";
}

export function toClickHouseRow(
  event: ParsedChatAnalyticsEvent,
  source: "client" | "server"
): ClickHouseChatEventRow {
  return {
    event_id: event.eventId?.trim() || crypto.randomUUID(),
    event_time: formatClickHouseTimestamp(event.eventTime),
    event_name: event.eventName,
    event_source: source,
    session_id: event.sessionId.slice(0, 80),
    channel: event.channel,
    unit_id: event.unitId.slice(0, 80),
    language: event.language,
    input_method: event.inputMethod,
    provider: event.provider.slice(0, 40),
    turn_index: event.turnIndex,
    latency_ms: event.latencyMs,
    message_chars: event.messageChars,
    reply_chars: event.replyChars,
    has_image: event.hasImage ? 1 : 0,
    handover: event.handover ? 1 : 0,
    safety: event.safety ? 1 : 0,
    has_wizard: event.hasWizard ? 1 : 0,
    follow_up_count: event.followUpCount,
    has_credentials: event.hasCredentials ? 1 : 0,
    status_code: event.statusCode,
    wizard_id: event.wizardId.slice(0, 64),
    wizard_step: event.wizardStep.slice(0, 64),
    error_code: event.errorCode.slice(0, 64),
    viewport_width: event.viewportWidth,
    is_mobile: event.isMobile ? 1 : 0,
    metadata: serializeMetadata(event.metadata),
  };
}

/**
 * Records a server-side chat usability event to ClickHouse.
 * Safe to invoke inside Next.js `after()` — never throws.
 */
export async function recordServerChatEvent(
  input: ChatAnalyticsEventInput
): Promise<ClickHouseInsertResult> {
  const parsed = ChatAnalyticsEventInputSchema.safeParse(input);
  if (!parsed.success) {
    return { ok: false, inserted: 0, error: "INVALID_EVENT" };
  }
  const row = toClickHouseRow(parsed.data, "server");
  return insertClickHouseRows([row as unknown as Record<string, unknown>]);
}

/**
 * Records a validated batch of client-side chat usability events to ClickHouse.
 */
export async function recordClientChatEvents(
  events: ParsedChatAnalyticsEvent[]
): Promise<ClickHouseInsertResult> {
  if (events.length === 0) {
    return { ok: true, skipped: true, inserted: 0 };
  }
  const rows = events.map(
    (event) => toClickHouseRow(event, "client") as unknown as Record<string, unknown>
  );
  return insertClickHouseRows(rows);
}
