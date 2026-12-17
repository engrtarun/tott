// Keyless-or-keyed web search + SSRF-safe page reader for AdminAssistant.
//
// Search adapter order (config WEB_SEARCH_PROVIDER=auto|tavily|brave|serper|bing):
//   tavily (TAVILY_API_KEY) → brave (BRAVE_SEARCH_API_KEY) → serper (SERPER_API_KEY)
//   → Bing RSS (no key).
// Page fetching is locked to public http(s) hosts: no localhost, private IPs,
// link-local/metadata, credentials, or non-80/443 ports; redirects are
// re-validated manually; bodies are capped at 1 MB and 12k returned chars.

export type SearchResult = {
  title: string;
  url: string;
  snippet: string;
  domain: string;
  source?: string;
};

export type WebSearchResponse = {
  provider: string;
  query: string;
  results: SearchResult[];
};

const USER_AGENT = "Mozilla/5.0 (compatible; TOTT-AdminAssistant/1.0)";
const MAX_FETCH_BYTES = 1_000_000;
const MAX_REDIRECTS = 3;

function decodeEntities(input: string): string {
  return input
    .replace(/<!\[CDATA\[([\s\S]*?)\]\]>/g, "$1")
    .replace(/&nbsp;/gi, " ")
    .replace(/&amp;/gi, "&")
    .replace(/&lt;/gi, "<")
    .replace(/&gt;/gi, ">")
    .replace(/&quot;/gi, '"')
    .replace(/&#39;|&apos;/gi, "'")
    .replace(/&#x([0-9a-f]+);/gi, (_, hex: string) => {
      const code = Number.parseInt(hex, 16);
      return Number.isFinite(code) ? String.fromCodePoint(code) : "";
    })
    .replace(/&#(\d+);/g, (_, dec: string) => {
      const code = Number.parseInt(dec, 10);
      return Number.isFinite(code) ? String.fromCodePoint(code) : "";
    });
}

function stripTags(html: string): string {
  return decodeEntities(
    html
      .replace(/<script[\s\S]*?<\/script>/gi, " ")
      .replace(/<style[\s\S]*?<\/style>/gi, " ")
      .replace(/<noscript[\s\S]*?<\/noscript>/gi, " ")
      .replace(/<svg[\s\S]*?<\/svg>/gi, " ")
      .replace(/<[^>]+>/g, " "),
  )
    .replace(/\s+/g, " ")
    .trim();
}

function isPrivateIpv4(host: string): boolean {
  const parts = host.split(".").map((part) => Number(part));
  if (parts.length !== 4 || parts.some((part) => !Number.isInteger(part) || part < 0 || part > 255)) return false;
  const [a, b] = parts;
  if (a === 0 || a === 10 || a === 127) return true;
  if (a === 169 && b === 254) return true;
  if (a === 172 && b >= 16 && b <= 31) return true;
  if (a === 192 && b === 168) return true;
  if (a === 100 && b >= 64 && b <= 127) return true;
  if (a >= 224) return true;
  return false;
}

/** Public http(s) URL validation used before every fetch and redirect. */
export function validatePublicHttpUrl(raw: string): URL {
  let url: URL;
  try {
    url = new URL(raw.trim());
  } catch {
    throw new Error("Invalid URL");
  }
  if (url.protocol !== "http:" && url.protocol !== "https:") {
    throw new Error("Only http(s) URLs are allowed");
  }
  if (url.username || url.password) throw new Error("URLs with credentials are not allowed");
  if (url.port && url.port !== "80" && url.port !== "443") {
    throw new Error("Only standard web ports (80/443) are allowed");
  }
  const host = url.hostname.toLowerCase().replace(/\.$/, "");
  if (!host) throw new Error("URL has no host");
  // IPv6 literals (bracketed) are rejected outright: loopback, ULA, mapped
  // and link-local forms all live here, and public sites use DNS names.
  const bareHost = host.startsWith("[") && host.endsWith("]") ? host.slice(1, -1) : host;
  if (
    bareHost.includes(":") ||
    bareHost === "0.0.0.0" ||
    bareHost === "localhost" ||
    bareHost.endsWith(".localhost") ||
    bareHost.endsWith(".local") ||
    bareHost.endsWith(".internal") ||
    bareHost.endsWith(".home.arpa") ||
    bareHost === "metadata.google.internal" ||
    bareHost === "metadata" ||
    isPrivateIpv4(bareHost) ||
    (!bareHost.includes(".") && !bareHost.includes(":"))
  ) {
    throw new Error("Private, local or metadata hosts are blocked");
  }
  return url;
}

export function extractReadableHtml(html: string): { title: string; text: string } {
  const titleMatch = /<title[^>]*>([\s\S]*?)<\/title>/i.exec(html);
  const title = titleMatch ? stripTags(titleMatch[1]) : "";
  const body = html
    .replace(/<head[\s\S]*?<\/head>/i, " ")
    .replace(/<script[\s\S]*?<\/script>/gi, " ")
    .replace(/<style[\s\S]*?<\/style>/gi, " ")
    .replace(/<noscript[\s\S]*?<\/noscript>/gi, " ")
    .replace(/<svg[\s\S]*?<\/svg>/gi, " ")
    .replace(/<\/(p|div|section|article|li|tr|h[1-6]|br)>/gi, "\n")
    .replace(/<br\s*\/?>/gi, "\n")
    .replace(/<[^>]+>/g, " ");
  const text = decodeEntities(body)
    .replace(/[ \t]+/g, " ")
    .replace(/\n\s*\n+/g, "\n")
    .trim();
  return { title: title.slice(0, 200), text };
}

export async function fetchPublicPage(
  rawUrl: string,
  maxChars = 8000,
): Promise<{
  url: string;
  finalUrl: string;
  title: string;
  contentType: string;
  text: string;
  truncated: boolean;
}> {
  const limit = Math.max(200, Math.min(12_000, Math.floor(maxChars)));
  let current = validatePublicHttpUrl(rawUrl);

  for (let hop = 0; hop <= MAX_REDIRECTS; hop += 1) {
    const response = await fetch(current.toString(), {
      method: "GET",
      redirect: "manual",
      headers: {
        "User-Agent": USER_AGENT,
        Accept: "text/html,application/xhtml+xml,text/plain,application/json;q=0.9,*/*;q=0.1",
      },
      signal: AbortSignal.timeout(12_000),
    }).catch((error: Error) => {
      throw new Error(`Fetch failed: ${error.message}`);
    });

    if (response.status >= 300 && response.status < 400) {
      const location = response.headers.get("location");
      if (!location) throw new Error("Redirect without a Location header");
      if (hop === MAX_REDIRECTS) throw new Error("Too many redirects");
      current = validatePublicHttpUrl(new URL(location, current).toString());
      continue;
    }
    if (!response.ok) throw new Error(`Page returned HTTP ${response.status}`);

    const contentType = (response.headers.get("content-type") ?? "text/html").split(";")[0].trim().toLowerCase();
    const allowed = ["text/html", "application/xhtml+xml", "text/plain", "application/json"];
    if (!allowed.includes(contentType)) {
      throw new Error(`Unsupported content type: ${contentType}`);
    }
    const declared = Number(response.headers.get("content-length") ?? "0");
    if (Number.isFinite(declared) && declared > MAX_FETCH_BYTES) {
      throw new Error("Page is larger than the 1 MB limit");
    }

    const raw = (await response.text()).slice(0, MAX_FETCH_BYTES);
    let title = "";
    let text: string;
    if (contentType === "text/html" || contentType === "application/xhtml+xml") {
      const readable = extractReadableHtml(raw);
      title = readable.title;
      text = readable.text;
    } else {
      text = raw.trim();
    }
    const truncated = text.length > limit || raw.length >= MAX_FETCH_BYTES;
    return {
      url: rawUrl,
      finalUrl: current.toString(),
      title,
      contentType,
      text: text.slice(0, limit),
      truncated,
    };
  }
  throw new Error("Too many redirects");
}

function domainOf(url: string): string {
  try {
    return new URL(url).hostname.replace(/^www\./, "");
  } catch {
    return "";
  }
}

async function searchTavily(query: string, count: number): Promise<WebSearchResponse> {
  const response = await fetch("https://api.tavily.com/search", {
    method: "POST",
    headers: { "Content-Type": "application/json", Authorization: `Bearer ${process.env.TAVILY_API_KEY}` },
    body: JSON.stringify({ query, max_results: count, search_depth: "basic" }),
    signal: AbortSignal.timeout(12_000),
  });
  if (!response.ok) throw new Error(`Tavily HTTP ${response.status}`);
  const body = (await response.json()) as { results?: Array<{ title?: string; url?: string; content?: string }> };
  return {
    provider: "tavily",
    query,
    results: (body.results ?? [])
      .filter((row) => row.url)
      .slice(0, count)
      .map((row) => ({
        title: row.title ?? domainOf(row.url ?? ""),
        url: row.url ?? "",
        snippet: (row.content ?? "").slice(0, 400),
        domain: domainOf(row.url ?? ""),
      })),
  };
}

async function searchBrave(query: string, count: number): Promise<WebSearchResponse> {
  const url = new URL("https://api.search.brave.com/res/v1/web/search");
  url.searchParams.set("q", query);
  url.searchParams.set("count", String(count));
  const response = await fetch(url.toString(), {
    headers: { Accept: "application/json", "X-Subscription-Token": process.env.BRAVE_SEARCH_API_KEY ?? "" },
    signal: AbortSignal.timeout(12_000),
  });
  if (!response.ok) throw new Error(`Brave HTTP ${response.status}`);
  const body = (await response.json()) as {
    web?: { results?: Array<{ title?: string; url?: string; description?: string }> };
  };
  return {
    provider: "brave",
    query,
    results: (body.web?.results ?? []).slice(0, count).map((row) => ({
      title: row.title ?? "",
      url: row.url ?? "",
      snippet: stripTags(row.description ?? "").slice(0, 400),
      domain: domainOf(row.url ?? ""),
    })),
  };
}

async function searchSerper(query: string, count: number): Promise<WebSearchResponse> {
  const response = await fetch("https://google.serper.dev/search", {
    method: "POST",
    headers: { "Content-Type": "application/json", "X-API-KEY": process.env.SERPER_API_KEY ?? "" },
    body: JSON.stringify({ q: query, num: count }),
    signal: AbortSignal.timeout(12_000),
  });
  if (!response.ok) throw new Error(`Serper HTTP ${response.status}`);
  const body = (await response.json()) as { organic?: Array<{ title?: string; link?: string; snippet?: string }> };
  return {
    provider: "serper",
    query,
    results: (body.organic ?? []).slice(0, count).map((row) => ({
      title: row.title ?? "",
      url: row.link ?? "",
      snippet: (row.snippet ?? "").slice(0, 400),
      domain: domainOf(row.link ?? ""),
    })),
  };
}

function parseRssItems(xml: string, count: number): SearchResult[] {
  const results: SearchResult[] = [];
  const itemPattern = /<item>([\s\S]*?)<\/item>/gi;
  let match: RegExpExecArray | null;
  while ((match = itemPattern.exec(xml)) !== null && results.length < count) {
    const block = match[1];
    const tag = (name: string) =>
      new RegExp(`<${name}>([\\s\\S]*?)<\\/${name}>`, "i").exec(block)?.[1] ?? "";
    const url = decodeEntities(tag("link")).trim();
    if (!url) continue;
    results.push({
      title: stripTags(tag("title")),
      url,
      snippet: stripTags(tag("description")).slice(0, 400),
      domain: domainOf(url),
      source: stripTags(tag("pubDate")) || undefined,
    });
  }
  return results;
}

async function searchBing(query: string, count: number): Promise<WebSearchResponse> {
  const url = new URL("https://www.bing.com/search");
  url.searchParams.set("format", "rss");
  url.searchParams.set("q", query);
  url.searchParams.set("count", String(count));
  const response = await fetch(url.toString(), {
    headers: { "User-Agent": USER_AGENT, Accept: "application/rss+xml,application/xml,text/xml" },
    signal: AbortSignal.timeout(12_000),
  });
  if (!response.ok) throw new Error(`Bing RSS HTTP ${response.status}`);
  const xml = await response.text();
  return { provider: "bing-rss", query, results: parseRssItems(xml, count) };
}

type SearchCacheEntry = { at: number; value: WebSearchResponse };
const searchCache = new Map<string, SearchCacheEntry>();
const SEARCH_CACHE_MS = 10 * 60_000;

export async function runWebSearch(query: string, count = 5): Promise<WebSearchResponse> {
  const clean = query.trim().slice(0, 300);
  if (!clean) throw new Error("web_search needs a query");
  const limit = Math.max(1, Math.min(8, Math.floor(count)));
  const cacheKey = `${clean.toLowerCase()}:${limit}`;
  const cached = searchCache.get(cacheKey);
  if (cached && Date.now() - cached.at < SEARCH_CACHE_MS) return cached.value;

  const configured = (process.env.WEB_SEARCH_PROVIDER ?? "auto").trim().toLowerCase();
  const steps: Array<{ name: string; ready: boolean; run: () => Promise<WebSearchResponse> }> = [
    { name: "tavily", ready: Boolean(process.env.TAVILY_API_KEY), run: () => searchTavily(clean, limit) },
    { name: "brave", ready: Boolean(process.env.BRAVE_SEARCH_API_KEY), run: () => searchBrave(clean, limit) },
    { name: "serper", ready: Boolean(process.env.SERPER_API_KEY), run: () => searchSerper(clean, limit) },
    { name: "bing", ready: true, run: () => searchBing(clean, limit) },
  ];
  const order =
    configured === "auto"
      ? steps.filter((step) => step.ready)
      : steps.filter((step) => step.name === configured);

  if (order.length === 0) {
    throw new Error(`WEB_SEARCH_PROVIDER=${configured} is not configured (missing API key)`);
  }

  const failures: string[] = [];
  for (const step of order) {
    try {
      const value = await step.run();
      if (value.results.length === 0) failures.push(`${step.name}: no results`);
      else {
        if (searchCache.size > 50) searchCache.clear();
        searchCache.set(cacheKey, { at: Date.now(), value });
        return value;
      }
    } catch (error) {
      failures.push(`${step.name}: ${(error as Error).message}`);
    }
  }
  throw new Error(`Web search failed (${failures.join(" · ").slice(0, 300)})`);
}

export function webSearchStatus(): {
  provider: string;
  configured: boolean;
  keyed: boolean;
} {
  const configured = (process.env.WEB_SEARCH_PROVIDER ?? "auto").trim().toLowerCase();
  const keyed = Boolean(process.env.TAVILY_API_KEY || process.env.BRAVE_SEARCH_API_KEY || process.env.SERPER_API_KEY);
  return {
    provider: configured === "auto" ? (keyed ? "auto (keyed)" : "bing-rss") : configured,
    configured: configured === "bing" || configured === "auto" || (configured === "tavily" && Boolean(process.env.TAVILY_API_KEY)) || (configured === "brave" && Boolean(process.env.BRAVE_SEARCH_API_KEY)) || (configured === "serper" && Boolean(process.env.SERPER_API_KEY)),
    keyed,
  };
}
