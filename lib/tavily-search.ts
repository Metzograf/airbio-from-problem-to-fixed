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

const TROUBLESHOOTING_OR_LOCAL_RE =
  /(waschmaschine|washing machine|washer|spülmaschine|geschirrspüler|dishwasher|trockner|dryer|herd|ofen|oven|stove|kühlschrank|fridge|kaffeemaschine|coffee|fernseher|tv|therme|boiler|heizung|heating|router|fritz|wlan|wifi|lampe|licht|sicherung|fuse|kaputt|broken|geht nicht|not working|error|fehler|supermarket|supermarkt|pharmacy|apotheke|restaurant|cafe|transport|ubahn|u-bahn|sbahn|s-bahn|tram|bus|station|bahnhof|parking|parken|museum|weather|wetter|stain|fleck)/i;

function scrubGuestPiiFromSearchText(text: string): string {
  return text
    .replace(/[A-Z0-9._%+-]+@[A-Z0-9.-]+\.[A-Z]{2,}/gi, "")
    .replace(/\brsv-[a-z0-9_-]+\b/gi, "")
    .replace(/\+?\d[\d\s().-]{5,}\d/g, "")
    .replace(/\b\d{4,}\b#?/g, "")
    .replace(/\s{2,}/g, " ")
    .trim();
}

/**
 * Decides whether an incoming guest message can benefit from Tavily web search
 * (strictly appliance/device troubleshooting or local area queries, never personal/account messages).
 */
export function shouldSearchTavily(message: string): boolean {
  const trimmed = message.trim();
  if (trimmed.length < 6) return false;
  if (!TROUBLESHOOTING_OR_LOCAL_RE.test(trimmed)) return false;
  return scrubGuestPiiFromSearchText(trimmed).length >= 4;
}

export function buildTavilySupportQuery(params: {
  message: string;
  recentHistoryText?: string;
  unitCity: string;
  unitTechSummary?: string;
}): string {
  const { message, recentHistoryText = "", unitCity, unitTechSummary = "" } = params;
  const safeMessage = scrubGuestPiiFromSearchText(message);
  const combined = `${scrubGuestPiiFromSearchText(recentHistoryText)} ${safeMessage}`.trim();
  const lower = combined.toLowerCase();

  // Appliance / technical troubleshooting query
  if (
    /(waschmaschine|washing machine|washer|spülmaschine|geschirrspüler|dishwasher|trockner|dryer|herd|ofen|oven|stove|kühlschrank|fridge|kaffeemaschine|coffee|fernseher|tv|therme|boiler|heizung|heating|router|fritz|wlan|wifi|lampe|licht|sicherung|fuse|kaputt|broken|geht nicht|not working|error|fehler)/i.test(
      lower
    )
  ) {
    const brandHint =
      unitTechSummary && /(vaillant|fritz|bosch|siemens|miele|aeg|bauknecht)/i.test(unitTechSummary)
        ? scrubGuestPiiFromSearchText(unitTechSummary).slice(0, 60)
        : "";
    return `${safeMessage.slice(0, 120)} ${brandHint} simple guest troubleshooting check error causes`.trim();
  }

  // Local city / neighbourhood help query
  return `${unitCity} ${safeMessage.slice(0, 120)}`.trim();
}

export async function searchTavilyForGuestSupport(params: {
  message: string;
  recentHistoryText?: string;
  unitCity: string;
  unitTechSummary?: string;
  fetchImpl?: typeof fetch;
}): Promise<TavilySearchContext> {
  const query = buildTavilySupportQuery(params);
  if (!isTavilyConfigured() || !shouldSearchTavily(params.message)) {
    return { used: false, query, snippets: [] };
  }

  const apiKey = process.env.TAVILY_API_KEY!.trim();
  const fetchFn = params.fetchImpl ?? globalThis.fetch;
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), 3500);

  try {
    const res = await fetchFn("https://api.tavily.com/search", {
      method: "POST",
      headers: {
        "Content-Type": "application/json",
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

    if (!res.ok) {
      return { used: false, query, snippets: [] };
    }

    const data = (await res.json()) as {
      answer?: string;
      results?: Array<{ title?: string; url?: string; content?: string }>;
    };

    const snippets: TavilySnippet[] = (data.results ?? [])
      .slice(0, 3)
      .map((r) => ({
        title: (r.title ?? "Web reference").trim(),
        url: (r.url ?? "").trim(),
        content: (r.content ?? "").replace(/\s+/g, " ").trim().slice(0, 280),
      }))
      .filter((s) => s.content.length > 0);

    return {
      used: snippets.length > 0 || Boolean(data.answer),
      query,
      answer: data.answer?.trim(),
      snippets,
    };
  } catch {
    return { used: false, query, snippets: [] };
  } finally {
    clearTimeout(timer);
  }
}

export function formatTavilyContextForPrompt(ctx: TavilySearchContext): string {
  if (!ctx.used) return "";
  const lines: string[] = [];
  if (ctx.answer) {
    lines.push(`Summary: ${ctx.answer}`);
  }
  for (const s of ctx.snippets) {
    lines.push(`- [${s.title}]: ${s.content}`);
  }
  return lines.join("\n");
}
