// Automatic Hindi news channel discovery.
//
// The live news system does not depend on a hand-maintained list: it seeds from
// trusted broadcaster channel IDs and discovers additional Hindi news channels
// from YouTube search, then verifies that each has an active embeddable live
// stream. Useful for self-healing when a broadcaster renames its handle or
// goes off-air.
//
// No Node built-ins: safe on Cloudflare Workers.

import { LIVE_CHANNELS, type LiveChannel, type LiveChannelCategory } from "./live-channels.ts";
import { resolveLiveChannel, type LiveState } from "./live-resolver.ts";

export const DISCOVERY_QUERIES = [
  "hindi news live",
  "हिंदी न्यूज़ लाइव",
  "breaking news hindi live",
  "उत्तर प्रदेश समाचार लाइव",
  "राजस्थान न्यूज़ लाइव",
  "बिहार झारखंड समाचार लाइव",
  "मध्य प्रदेश छत्तीसगढ़ न्यूज़ लाइव",
  "हरियाणा समाचार लाइव",
  "दिल्ली एनसीआर न्यूज़ लाइव",
  "उत्तराखंड समाचार लाइव",
  "हिमाचल प्रदेश न्यूज़ लाइव",
  "पश्चिम बंगाल हिंदी न्यूज़ लाइव",
  "हिंदी बिज़नेस न्यूज़ लाइव",
  "शेयर बाजार हिंदी समाचार लाइव",
  "स्थानीय समाचार हिंदी लाइव",
  "टीवी न्यूज़ Hindi live tv",
];

const UA =
  "Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0.0.0 Safari/537.36";

// Scripts of languages we exclude so "only Hindi" stays true during discovery.
const OTHER_INDIAN_SCRIPTS = /[\u0980-\u09FF\u0A00-\u0A7F\u0B80-\u0BFF\u0C00-\u0C7F\u0C80-\u0CFF\u0D00-\u0D7F]/;
const OTHER_LANGUAGE_WORDS =
  /\b(tamil|telugu|marathi|bengali|bangla|kannada|malayalam|punjabi|gujarati|odia|assamese|urdu|english|korean|japanese|spanish|france|russia)\b/i;
const HINDI_SIGNALS = /[\u0900-\u097F]|\b(hindi|samachar|khabar|aaj tak|bharatvarsh|navbharat|news18|ndtv india|abp|zee news|republic bharat|india tv|news nation|dd news|sansad|awaaz|swadesh|samay|bharat)\b/i;
const BUSINESS_SIGNALS = /\b(business|awaaz|swadesh|market|share|stock|money|paisa)\b/i;

const REGIONS: Array<{ pattern: RegExp; label: string }> = [
  { pattern: /rajasthan|राजस्थान/i, label: "Rajasthan" },
  { pattern: /bihar|jharkhand|बिहार|झारखंड/i, label: "Bihar / Jharkhand" },
  { pattern: /madhya pradesh|chhattisgarh|mpcg|मध्य प्रदेश|छत्तीसगढ़/i, label: "MP / Chhattisgarh" },
  { pattern: /uttar pradesh|uttarakhand|upuk|उत्तर प्रदेश|उत्तराखंड|ganga/i, label: "UP / Uttarakhand" },
  { pattern: /himachal|हिमाचल/i, label: "Himachal Pradesh" },
  { pattern: /west bengal|bengal|kolkata|calcutta|बंगाल|कोलकाता/i, label: "West Bengal" },
  { pattern: /haryana|हरियाणा/i, label: "Haryana" },
  { pattern: /delhi|ncr|दिल्ली/i, label: "Delhi NCR / Haryana" },
  { pattern: /punjab|पंजाब/i, label: "Punjab" },
];

const ACCENTS = [
  "#e2231a", "#f57c00", "#d71920", "#f26522", "#e30613", "#d81b60",
  "#c62828", "#e65100", "#1565c0", "#00a6a6", "#6a1b9a", "#00897b",
  "#ef6c00", "#3949ab", "#ad1457", "#2e7d32", "#00838f", "#f9a825",
];

function slugify(name: string): string {
  return (
    name
      .toLowerCase()
      .replace(/[^a-z0-9]+/g, "-")
      .replace(/^-|-$/g, "")
      .slice(0, 48) || "channel"
  );
}

function accentFor(channelId: string): string {
  let hash = 0;
  for (let i = 0; i < channelId.length; i++) hash = (hash * 31 + channelId.charCodeAt(i)) >>> 0;
  return ACCENTS[hash % ACCENTS.length];
}

export function isHindiNewsTitle(title: string, handle?: string): boolean {
  const text = `${title} ${handle ?? ""}`;
  if (OTHER_INDIAN_SCRIPTS.test(text) || OTHER_LANGUAGE_WORDS.test(text)) return false;
  return HINDI_SIGNALS.test(text);
}

function guessRegion(title: string): string {
  for (const { pattern, label } of REGIONS) {
    if (pattern.test(title)) return label;
  }
  return "National";
}

function guessCategory(title: string): LiveChannelCategory {
  if (BUSINESS_SIGNALS.test(title)) return "business";
  return guessRegion(title) === "National" ? "national" : "regional";
}

function parseSubscribers(text: string | undefined): number {
  if (!text) return 0;
  const m = text.match(/([\d.]+)\s*([KMB])/i);
  if (!m) return 0;
  const mult = ({ K: 1e3, M: 1e6, B: 1e9 } as Record<string, number>)[m[2].toUpperCase()] ?? 1;
  return parseFloat(m[1]) * mult;
}

type Candidate = {
  title: string;
  channelId: string;
  handle: string | null;
  logo: string | null;
  subscribers: number;
  score: number;
};

/** Normalise a YouTube channel avatar to a small remote CDN logo URL. */
function normalizeLogoUrl(url: string | undefined): string | null {
  if (!url) return null;
  const base = url.split("=")[0];
  if (!/^https:\/\/yt3\.(googleusercontent|ggpht)\.com\//.test(base)) return null;
  return `${base}=s240-c-k-c0x00ffffff-no-rj`;
}

function parseInitialData(html: string): unknown | null {
  const marker = "var ytInitialData = ";
  const start = html.indexOf(marker);
  if (start === -1) return null;
  const jsonStart = start + marker.length;
  let depth = 0;
  let inString = false;
  let escaped = false;
  for (let i = jsonStart; i < html.length && i < jsonStart + 4_000_000; i++) {
    const ch = html[i];
    if (inString) {
      if (escaped) escaped = false;
      else if (ch === "\\") escaped = true;
      else if (ch === '"') inString = false;
      continue;
    }
    if (ch === '"') inString = true;
    else if (ch === "{") depth++;
    else if (ch === "}") {
      depth--;
      if (depth === 0) {
        try {
          return JSON.parse(html.slice(jsonStart, i + 1));
        } catch {
          return null;
        }
      }
    }
  }
  return null;
}

async function searchChannels(query: string): Promise<Candidate[]> {
  const url = `https://www.youtube.com/results?search_query=${encodeURIComponent(query)}&sp=EgIQAg%253D%253D`;
  try {
    const res = await fetch(url, {
      headers: { "user-agent": UA, "accept-language": "hi-IN,hi;q=0.9,en-IN;q=0.8" },
      signal: AbortSignal.timeout(18_000),
    });
    if (!res.ok) return [];
    const data = parseInitialData(await res.text());
    const found: Candidate[] = [];
    const walk = (node: unknown): void => {
      if (!node || typeof node !== "object") return;
      if ("channelRenderer" in node) {
        const c = (node as { channelRenderer?: Record<string, unknown> }).channelRenderer;
        if (c) {
          const title = (((c.title as { simpleText?: string })?.simpleText ||
            (c.title as { runs?: Array<{ text?: string }> })?.runs?.[0]?.text ||
            "") as string).trim();
          const channelId = String(c.channelId || "");
          const handle =
            ((c.subscriberCountText as { simpleText?: string })?.simpleText || "").match(/@[\w.-]+/)?.[0] ??
            null;
          const subscriberText = (c.subscriberCountText as { simpleText?: string })?.simpleText;
          const subscribers = parseSubscribers(subscriberText);
          const thumbs =
            (c.thumbnail as { thumbnails?: Array<{ url?: string }> })?.thumbnails ?? [];
          const logo = normalizeLogoUrl(thumbs[thumbs.length - 1]?.url ?? thumbs[0]?.url);
          if (channelId && title && isHindiNewsTitle(title, handle ?? undefined)) {
            found.push({
              title,
              channelId,
              handle,
              logo,
              subscribers,
              score: Math.log10(1 + subscribers) * 10 + (/news|समाचार|न्यूज़/i.test(title) ? 8 : 0),
            });
          }
        }
      }
      for (const value of Object.values(node)) {
        if (value && typeof value === "object") walk(value);
      }
    };
    walk(data);
    return found;
  } catch {
    return [];
  }
}

export type DiscoveryResult = {
  channels: LiveChannel[];
  states: Record<string, LiveState>;
  discoveredCount: number;
  checkedAt: string;
};

/**
 * Discover live Hindi news channels. Pinned catalog entries are always kept
 * first (stable identity/order); extra live Hindi channels found via search
 * fill any remaining slots up to `limit`.
 */
export async function discoverHindiNewsChannels(limit = LIVE_CHANNELS.length): Promise<DiscoveryResult> {
  const pinned = LIVE_CHANNELS.slice(0, limit);
  const pinnedIds = new Set(pinned.map((c) => c.channelId));
  const states: Record<string, LiveState> = {};

  const queryQueue = [...DISCOVERY_QUERIES];
  const candidates = new Map<string, Candidate>();
  await Promise.all(
    Array.from({ length: 3 }, async () => {
      while (queryQueue.length) {
        const query = queryQueue.shift();
        if (!query) continue;
        for (const c of await searchChannels(query)) {
          if (pinnedIds.has(c.channelId)) continue;
          const prev = candidates.get(c.channelId);
          if (!prev || c.score > prev.score) candidates.set(c.channelId, c);
        }
      }
    }),
  );

  const extras = [...candidates.values()]
    .sort((a, b) => b.score - a.score)
    .slice(0, Math.max(0, limit - pinned.length) + 12)
    .map((c) => ({
      id: slugify(c.title),
      name: c.title,
      handle: c.handle || `@${c.channelId}`,
      channelId: c.channelId,
      region: guessRegion(c.title),
      category: guessCategory(c.title),
      accent: accentFor(c.channelId),
      logo: c.logo,
    }));

  // Verify pinned + extras concurrently with small bounded parallelism.
  const toCheck = [...pinned, ...extras];
  const checkQueue = [...toCheck];
  const liveIds = new Set<string>();
  await Promise.all(
    Array.from({ length: 3 }, async () => {
      while (checkQueue.length) {
        const channel = checkQueue.shift();
        if (!channel) continue;
        const state = await resolveLiveChannel(channel, { force: true });
        if (state) {
          states[channel.channelId] = state;
          liveIds.add(channel.channelId);
        }
      }
    }),
  );

  // Live channels lead; offline pinned entries are replaced by live discovered
  // ones first, then appended at the end to keep the catalog stable at `limit`.
  const chosen = pinned.filter((c) => liveIds.has(c.channelId));
  for (const extra of extras) {
    if (chosen.length >= limit) break;
    if (chosen.some((c) => c.id === extra.id || c.channelId === extra.channelId)) continue;
    if (liveIds.has(extra.channelId)) chosen.push(extra);
  }
  for (const c of pinned) {
    if (chosen.length >= limit) break;
    if (!chosen.includes(c)) chosen.push(c);
  }

  return {
    channels: chosen,
    states,
    discoveredCount: chosen.filter((c) => !pinnedIds.has(c.channelId)).length,
    checkedAt: new Date().toISOString(),
  };
}
