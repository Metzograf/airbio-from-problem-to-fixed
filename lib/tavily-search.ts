import fs from "node:fs";
import path from "node:path";

/**
 * Tavily web search, OPERATOR SIDE ONLY.
 *
 * - Never called from the guest path. Results are unverified web content and
 *   are never forwarded to a guest, never put into a guest prompt and never
 *   written into tickets. They are shown to the team next to the plan,
 *   labelled `WEB_SEARCH_LABEL`.
 * - A search runs only on an explicit operator action (`operatorOptIn: true`)
 *   and only when `TAVILY_API_KEY` is configured.
 * - Queries are scrubbed of personal data first: guest and staff names from
 *   data/, emails, phone numbers, reservation ids, door codes, passwords and
 *   other code-like tokens.
 */

export const WEB_SEARCH_LABEL = "Web search (unverified)";

export interface TavilySnippet {
  title: string;
  url: string;
  content: string;
}

export interface TavilySearchContext {
  used: boolean;
  query: string;
  answer?: string;
  snippets: TavilySnippet[];
  /** Always `WEB_SEARCH_LABEL`: show it wherever the result is displayed. */
  label?: string;
}

const PLACEHOLDER_PATTERNS = [
  /^your[_-]?tavily/i,
  /^tvly-your/i,
  /^replace[_-]?me/i,
  /^placeholder/i,
];

export function isTavilyConfigured(rawKey?: string): boolean {
  const key = (rawKey ?? process.env.TAVILY_API_KEY ?? "").trim();
  if (!key) return false;
  return !PLACEHOLDER_PATTERNS.some((p) => p.test(key));
}

const APPLIANCE_RE =
  /(waschmaschine|washing machine|washer|spülmaschine|geschirrspüler|dishwasher|trockner|dryer|herd|ofen|oven|stove|kühlschrank|fridge|kaffeemaschine|coffee|fernseher|\btv\b|therme|boiler|heizung|heating|router|fritz|wlan|wifi|lampe|licht|sicherung|fuse|kaputt|broken|geht nicht|not working|error|fehler)/i;

const TROUBLESHOOTING_OR_LOCAL_RE = new RegExp(
  `${APPLIANCE_RE.source}|(supermarket|supermarkt|pharmacy|apotheke|restaurant|cafe|transport|ubahn|u-bahn|sbahn|s-bahn|tram|bus|station|bahnhof|parking|parken|museum|weather|wetter|stain|fleck)`,
  "i"
);

// ---------------------------------------------------------------------------
// Personal data scrubbing
// ---------------------------------------------------------------------------

let cachedNames: string[] | null = null;

function escapeRegExp(s: string): string {
  return s.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
}

/**
 * Guest names (reservations) and person names (people.json, everything that
 * is not a team, tool or system). Longest first so full names go before
 * first names. Read once per process; failures give an empty list.
 */
function knownPersonNames(): string[] {
  if (cachedNames) return cachedNames;
  const names = new Set<string>();
  try {
    const dataDir = path.join(process.cwd(), "data");
    const reservations = JSON.parse(
      fs.readFileSync(path.join(dataDir, "reservations.json"), "utf8")
    ) as Array<{
      guest?: { fullName?: string; firstName?: string; lastName?: string };
    }>;
    for (const r of reservations) {
      for (const n of [r.guest?.fullName, r.guest?.firstName, r.guest?.lastName]) {
        if (n && n.trim().length >= 3) names.add(n.trim());
      }
    }
    const people = JSON.parse(
      fs.readFileSync(path.join(dataDir, "people.json"), "utf8")
    ) as Array<{ type?: string; name?: string }>;
    for (const p of people) {
      if (!p.name || ["Team", "Tool", "System"].includes(p.type ?? "")) continue;
      const full = p.name.trim();
      if (full.length >= 3) names.add(full);
      for (const part of full.split(/\s+/)) {
        if (part.length >= 4 && /^[A-ZÄÖÜ]/.test(part)) names.add(part);
      }
    }
  } catch {
    // No data available (e.g. tests outside the repo root): pattern rules still apply.
  }
  cachedNames = Array.from(names).sort((a, b) => b.length - a.length);
  return cachedNames;
}

/**
 * Removes personal data and secrets from text before it leaves the server.
 * Exported for tests and for any caller that logs a query.
 */
export function scrubPersonalDataForSearch(text: string): string {
  let out = String(text ?? "");
  out = out
    // emails
    .replace(/[A-Z0-9._%+-]+@[A-Z0-9.-]+\.[A-Z]{2,}/gi, " ")
    // URLs (may carry tokens or ids)
    .replace(/\bhttps?:\/\/\S+/gi, " ")
    // internal resource ids (rsv-, unt-, bld-, prp-, kne-, ...)
    .replace(/\b[a-z]{3}-[a-z0-9]{6,}\b/gi, " ")
    // phone numbers
    .replace(/\+?\d[\d\s().\/-]{5,}\d/g, " ")
    // door codes like 4471# and any long digit run
    .replace(/\b\d{3,}#?/g, " ")
    // code-like tokens that mix letters and digits (passwords, booking codes)
    .replace(/\b(?=[\w-]*\d)(?=[\w-]*[A-Za-zÄÖÜäöüß])[\w-]{6,}\b/g, " ")
    // "my name is X", "ich heiße X", "Frau X", "Mr X"
    .replace(
      /\b(my name is|ich heiße|ich heisse|mein name ist|frau|herr|mr\.?|mrs\.?|ms\.?)\s+[A-ZÄÖÜ][\p{L}'-]+(\s+[A-ZÄÖÜ][\p{L}'-]+)?/giu,
      " "
    );
  for (const name of knownPersonNames()) {
    out = out.replace(
      new RegExp(`(^|[^\\p{L}])${escapeRegExp(name)}(?=$|[^\\p{L}])`, "giu"),
      "$1 "
    );
  }
  return out.replace(/\s{2,}/g, " ").trim();
}

// ---------------------------------------------------------------------------
// Query building
// ---------------------------------------------------------------------------

/**
 * True when the text is about appliance troubleshooting or local help and
 * still has content after scrubbing. Personal or account topics do not qualify.
 */
export function shouldSearchTavily(message: string): boolean {
  const trimmed = message.trim();
  if (trimmed.length < 6) return false;
  if (!TROUBLESHOOTING_OR_LOCAL_RE.test(trimmed)) return false;
  return scrubPersonalDataForSearch(trimmed).length >= 4;
}

export function buildTavilySupportQuery(params: {
  message: string;
  recentHistoryText?: string;
  unitCity: string;
  unitTechSummary?: string;
}): string {
  const { message, recentHistoryText = "", unitCity, unitTechSummary = "" } = params;
  const safeMessage = scrubPersonalDataForSearch(message);
  const combined = `${scrubPersonalDataForSearch(recentHistoryText)} ${safeMessage}`.trim();

  if (APPLIANCE_RE.test(combined)) {
    const brandMatch = unitTechSummary.match(
      /(vaillant(?:\s+ecotec(?:\s+plus)?)?|fritz!?box(?:\s+\d{4})?|bosch|siemens|miele|aeg|bauknecht|rowenta)/i
    );
    const brandHint = brandMatch ? brandMatch[0] : "";
    return `${safeMessage.slice(0, 120)} ${brandHint} troubleshooting error causes`
      .replace(/\s{2,}/g, " ")
      .trim();
  }

  const safeCity = scrubPersonalDataForSearch(unitCity).slice(0, 40);
  return `${safeCity} ${safeMessage.slice(0, 120)}`.trim();
}

// ---------------------------------------------------------------------------
// Search
// ---------------------------------------------------------------------------

async function runTavilySearch(
  query: string,
  fetchImpl?: typeof fetch
): Promise<TavilySearchContext> {
  const empty: TavilySearchContext = {
    used: false,
    query,
    snippets: [],
    label: WEB_SEARCH_LABEL,
  };
  if (!isTavilyConfigured() || query.trim().length < 4) return empty;

  const apiKey = process.env.TAVILY_API_KEY!.trim();
  const fetchFn = fetchImpl ?? globalThis.fetch;
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), 3500);

  try {
    const res = await fetchFn("https://api.tavily.com/search", {
      method: "POST",
      headers: {
        "Content-Type": "application/json",
        Authorization: `Bearer ${apiKey}`,
      },
      body: JSON.stringify({
        api_key: apiKey,
        query,
        search_depth: "basic",
        include_answer: true,
        max_results: 3,
      }),
      signal: controller.signal,
    });

    if (!res.ok) return empty;

    const data = (await res.json()) as {
      answer?: string;
      results?: Array<{ title?: string; url?: string; content?: string }>;
    };

    const snippets: TavilySnippet[] = (data.results ?? [])
      .slice(0, 3)
      .map((r) => ({
        title: (r.title ?? "Web reference").replace(/\s+/g, " ").trim().slice(0, 120),
        url: (r.url ?? "").trim().slice(0, 300),
        content: (r.content ?? "").replace(/\s+/g, " ").trim().slice(0, 280),
      }))
      .filter((s) => s.content.length > 0 && /^https?:\/\//i.test(s.url));

    const answer = data.answer?.replace(/\s+/g, " ").trim().slice(0, 500);
    return {
      used: snippets.length > 0 || Boolean(answer),
      query,
      answer: answer || undefined,
      snippets,
      label: WEB_SEARCH_LABEL,
    };
  } catch {
    return empty;
  } finally {
    clearTimeout(timer);
  }
}

/**
 * Operator-requested web search (e.g. from the refine / agent-assist panel in
 * `/company`). `operatorOptIn` must be true: the caller passes it only when
 * the operator ticked "Web search (unverified)" for this request.
 */
export async function searchTavilyForOperator(params: {
  operatorOptIn: boolean;
  text: string;
  unitCity?: string;
  unitTechSummary?: string;
  fetchImpl?: typeof fetch;
}): Promise<TavilySearchContext> {
  const query = buildTavilySupportQuery({
    message: params.text,
    unitCity: params.unitCity ?? "",
    unitTechSummary: params.unitTechSummary,
  });
  if (params.operatorOptIn !== true) {
    return { used: false, query, snippets: [], label: WEB_SEARCH_LABEL };
  }
  return runTavilySearch(query, params.fetchImpl);
}

/**
 * @deprecated Kept for import compatibility only. Tavily is not part of the
 * guest path (merge decision 4). Without `operatorOptIn: true` this never
 * calls the network and returns `used: false`. Use `searchTavilyForOperator`.
 */
export async function searchTavilyForGuestSupport(params: {
  message: string;
  recentHistoryText?: string;
  unitCity: string;
  unitTechSummary?: string;
  fetchImpl?: typeof fetch;
  operatorOptIn?: boolean;
}): Promise<TavilySearchContext> {
  const query = buildTavilySupportQuery(params);
  if (params.operatorOptIn !== true || !shouldSearchTavily(params.message)) {
    return { used: false, query, snippets: [], label: WEB_SEARCH_LABEL };
  }
  return runTavilySearch(query, params.fetchImpl);
}

/**
 * Plain-text block for an operator view. Starts with `WEB_SEARCH_LABEL`.
 * Not for guest prompts.
 */
export function formatTavilyContextForPrompt(ctx: TavilySearchContext): string {
  if (!ctx.used) return "";
  const lines: string[] = [`${WEB_SEARCH_LABEL}:`];
  if (ctx.answer) {
    lines.push(`Summary: ${ctx.answer}`);
  }
  for (const s of ctx.snippets) {
    lines.push(`- [${s.title}] ${s.url}: ${s.content}`);
  }
  return lines.join("\n");
}
