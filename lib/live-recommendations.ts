// Live news "More like this" engine.
//
// Browser-safe (no Node built-ins, no storage access): it is imported by the
// /api/live/related route on the server, by the live player hook in the
// browser, and by `node --test` directly.
//
// Two layers, matching the movie rail:
//  1. Static similarity:
//     - news channels are scored on network, region, category, extracted
//       Hindi/English news topics and name tokens;
//     - movies are scored on topic/region affinity (e.g. crime news -> crime
//       thrillers, Haryana channels -> Haryanvi movies).
//  2. Contextual bandit (simplebandit): the client re-ranks the mixed slate
//     with local live-news watch taste + movie watch-history taste and trains
//     on clicks / "Not interested".

import { SimpleBandit } from 'simplebandit';
import type { IAction, IRecommendation } from 'simplebandit';
import type { LiveChannel, LiveChannelCategory } from './live-channels.ts';
import { compareTopLivePriority } from './live-priority.ts';
import {
  movieGenreTokens,
  movieRecFeatures,
  movieTagTokens,
  type RecMovie,
  type RelatedMovie,
} from './recommendation-core.ts';

// ---------------------------------------------------------------------------
// Types
// ---------------------------------------------------------------------------

export type NewsTopic =
  | 'politics'
  | 'business'
  | 'crime'
  | 'sports'
  | 'entertainment'
  | 'weather'
  | 'war'
  | 'science'
  | 'health'
  | 'education'
  | 'religion'
  | 'world'
  | 'agriculture'
  | 'infrastructure';

export type LiveChannelProfile = {
  id: string;
  name: string;
  network: string | null;
  region: string;
  category: LiveChannelCategory;
  topics: NewsTopic[];
  tokens: string[];
};

export type LiveChannelSuggestion = LiveChannel & {
  similarity: number;
  reason: string;
};

export type LiveRelatedNewsItem = {
  kind: 'news';
  key: string;
  id: string;
  channelId: string;
  handle: string;
  title: string;
  name: string;
  region: string;
  category: LiveChannelCategory;
  accent: string;
  logo?: string | null;
  similarity: number;
  reason: string;
  live: boolean;
  thumbnail: string | null;
  /** Hydrated live feed item (server adds this so a click swaps in place). */
  feedItem?: {
    videoId: string | null;
    title: string;
    thumbnail: string | null;
    logo?: string | null;
    isLive: boolean;
    resolvedAt: string | null;
    embedUrl: string | null;
  };
};

export type LiveRecMovie = RecMovie & { description?: string };

export type LiveRelatedMovieItem = RelatedMovie & {
  kind: 'movie';
  key: string;
  description?: string;
};

export type LiveRelatedItem = LiveRelatedNewsItem | LiveRelatedMovieItem;

export type LiveHistoryEntry = {
  channelId: string;
  name: string;
  region: string;
  category: LiveChannelCategory;
  network: string | null;
  topics: NewsTopic[];
  count: number;
  updatedAt: number;
};

export type LiveHistory = Record<string, LiveHistoryEntry>;

export type LiveTaste = {
  regions: Record<string, number>;
  categories: Record<string, number>;
  networks: Record<string, number>;
  topics: Record<string, number>;
};

// ---------------------------------------------------------------------------
// Constants
// ---------------------------------------------------------------------------

export const LIVE_BANDIT_STATE_KEY = 'tott-live-rec-bandit-v1';
export const LIVE_FEEDBACK_KEY = 'tott-live-rec-feedback-v1';
export const LIVE_HISTORY_KEY = 'tott-live-rec-history-v1';
export const DEFAULT_LIVE_NEWS_LIMIT = 6;
export const DEFAULT_LIVE_MOVIES_LIMIT = 4;
export const DEFAULT_LIVE_RELATED_LIMIT = DEFAULT_LIVE_NEWS_LIMIT + DEFAULT_LIVE_MOVIES_LIMIT;

const DEFAULT_BANDIT_WEIGHT = 0.18;
const MAX_BANDIT_CONTEXT = 18;
const LIVE_HISTORY_CAP = 25;

const CHANNEL_STOP_WORDS = new Set([
  'news',
  'live',
  'tv',
  'hindi',
  'channel',
  '24x7',
  '24',
  '7',
  'hd',
  'official',
  'media',
  'network',
  'digital',
  'the',
  'a',
  'of',
  'and',
]);

const TOPIC_LABELS: Record<NewsTopic, string> = {
  politics: 'Politics',
  business: 'Business & Markets',
  crime: 'Crime & Law',
  sports: 'Sports',
  entertainment: 'Entertainment',
  weather: 'Weather',
  war: 'Defence & Security',
  science: 'Tech & Science',
  health: 'Health',
  education: 'Education & Jobs',
  religion: 'Faith & Festivals',
  world: 'World Affairs',
  agriculture: 'Agriculture',
  infrastructure: 'Infrastructure',
};

const TOPIC_PATTERNS: Array<[NewsTopic, RegExp]> = [
  [
    'politics',
    /politics|political|election|chunav|चुनाव|सरकार|government|parliament|संसद|विधानसभा|lok sabha|लोकसभा|rajniti|राजनीति|leader|नेता|cabinet|मंत्री|mantri|chief minister|मुख्यमंत्री|prime minister|प्रधानमंत्री|party|पार्टी|vote|मतदान/i,
  ],
  [
    'business',
    /business|market|stock|share|money|paisa|economy|economic|finance|bank|trade|biz|बिजनेस|बाजार|शेयर|अर्थव्यवस्था|कारोबार|व्यापार|उद्योग|टैक्स|tax|budget|बजट|gst|ipo|sensex|nifty|rupee|रुपया|महंगाई|inflation/i,
  ],
  [
    'crime',
    /crime|police|murder|कत्ल|हत्या|court|कोर्ट|arrest|गिरफ्तार|scam|fraud|ठगी|धोखाधड़ी|encounter|gangster|corruption|भ्रष्टाचार|cbi|jail|जेल|मुकदमा|law\b|legal|कानून|न्याय|judiciary|high court|supreme court|पुलिस/i,
  ],
  ['sports', /sports?|क्रिकेट|cricket|football|kabaddi|कबड्डी|hockey|olympic|ipl|खेल|match|मैच/i],
  [
    'entertainment',
    /entertainment|bollywood|बॉलीवुड|film|movie|cinema|सिनेमा|serial|धारावाहिक|celebrity|फिल्म|manoranjan|मनोरंजन|music|संगीत/i,
  ],
  [
    'weather',
    /weather|मौसम|monsoon|मानसून|rain|बारिश|flood|बाढ़|heatwave|लू|cyclone|चक्रवात|cold wave|शीतलहर|temperature|तापमान/i,
  ],
  [
    'war',
    /defence|defense|army|सेना|fauj|फौज|border|सीमा|soldier|जवान|terror|आतंक|missile|मिसाइल|air strike|एयर स्ट्राइक|ceasefire|युद्ध|\bwar\b/i,
  ],
  [
    'science',
    /tech|technology|science|विज्ञान|isro|इसरो|space|अंतरिक्ष|artificial intelligence|\bai\b|robot|mobile|internet|cyber|साइबर|gadget|startup|स्टार्टअप/i,
  ],
  [
    'health',
    /health|स्वास्थ्य|hospital|अस्पताल|doctor|डॉक्टर|disease|बीमारी|medicine|दवा|vaccine|वैक्सीन|virus|कोरोना|covid|yoga|योग/i,
  ],
  [
    'education',
    /education|शिक्षा|exam|परीक्षा|result|रिजल्ट|admission|नौकरी|\bjob\b|vacancy|भर्ती|recruitment|sarkari|school|college|विश्वविद्यालय|university|board/i,
  ],
  [
    'religion',
    /religion|धर्म|dharma|temple|मंदिर|masjid|मस्जिद|church|गिरजाघर|puja|पूजा|festival|त्योहार|पर्व|yatra|यात्रा|kumbh|कुंभ|navratri|नवरात्रि|diwali|दिवाली|holi|होली|eid|ईद/i,
  ],
  [
    'world',
    /world|international|अंतरराष्ट्रीय|global|वैश्विक|america|अमेरिका|\busa\b|china|चीन|pakistan|पाकिस्तान|israel|इजराइल|ukraine|रूस|russia|foreign|विदेश/i,
  ],
  [
    'agriculture',
    /agriculture|किसान|farmer|खेती|farming|mandi|मंडी|फसल|crop|irrigation|सिंचाई/i,
  ],
  [
    'infrastructure',
    /traffic|यातायात|metro|मेट्रो|road|सड़क|highway|हाईवे|railway|रेल|train|ट्रेन|bridge|पुल|power|बिजली|water|पानी|development|विकास|smart city/i,
  ],
];

const NETWORK_RULES: Array<[RegExp, string]> = [
  [/news ?18/i, 'News18'],
  [/\bndtv\b/i, 'NDTV'],
  [/\babp\b/i, 'ABP'],
  [/\bzee\b/i, 'Zee'],
  [/tv ?9/i, 'TV9'],
  [/\bnews ?24\b/i, 'News24'],
  [/\bindia news\b/i, 'India News'],
  [/india today/i, 'India Today'],
  [/etv bharat/i, 'ETV Bharat'],
  [/\bdd\b|doordarshan/i, 'DD'],
  [/news state/i, 'News State'],
  [/\bdb live\b/i, 'DB Live'],
  [/\bjhalko\b/i, 'Jhalko'],
  [/dainik jagran|^jagran\b/i, 'Jagran'],
  [/punjab kesari/i, 'Punjab Kesari'],
  [/amar ujala/i, 'Amar Ujala'],
  [/^4pm\b/i, '4PM'],
  [/\btak$/i, 'Tak'],
  [/^total tv\b/i, 'Total TV'],
  [/^sa news\b/i, 'SA News'],
  [/^clean news\b/i, 'Clean News'],
  [/^news ?11\b/i, 'News11'],
];

// ---------------------------------------------------------------------------
// Small pure helpers
// ---------------------------------------------------------------------------

function clamp01(value: number): number {
  if (!Number.isFinite(value)) return 0;
  return Math.min(1, Math.max(0, value));
}

function unique<T>(values: T[]): T[] {
  const seen = new Set<T>();
  const out: T[] = [];
  for (const value of values) {
    if (seen.has(value)) continue;
    seen.add(value);
    out.push(value);
  }
  return out;
}

function slugPart(value: string): string {
  return String(value ?? '')
    .trim()
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, '-')
    .replace(/^-+|-+$/g, '')
    .slice(0, 40);
}

export function topicLabel(topic: NewsTopic): string {
  return TOPIC_LABELS[topic] ?? topic;
}

/** Extract Hindi/English news topics from a channel name or live stream title. */
export function extractNewsTopics(text: string): NewsTopic[] {
  const value = String(text ?? '');
  if (!value.trim()) return [];
  const topics: NewsTopic[] = [];
  for (const [topic, pattern] of TOPIC_PATTERNS) {
    if (pattern.test(value)) topics.push(topic);
  }
  return topics;
}

export function detectLiveNetwork(name: string): string | null {
  const value = String(name ?? '').trim();
  if (!value) return null;
  for (const [pattern, network] of NETWORK_RULES) {
    if (pattern.test(value)) return network;
  }
  return null;
}

function nameTokens(name: string): string[] {
  return unique(
    String(name ?? '')
      .toLowerCase()
      .replace(/[^a-z0-9\s]+/g, ' ')
      .split(/\s+/)
      .map((token) => token.trim())
      .filter((token) => token.length > 1 && !CHANNEL_STOP_WORDS.has(token)),
  );
}

// ---------------------------------------------------------------------------
// Channel profile + static news similarity
// ---------------------------------------------------------------------------

export function buildChannelProfile(
  channel: Pick<LiveChannel, 'id' | 'name' | 'region' | 'category'>,
  liveTitle = '',
): LiveChannelProfile {
  const network = detectLiveNetwork(channel.name);
  const topics = unique(extractNewsTopics(`${channel.name} ${liveTitle}`));
  if (channel.category === 'business' && !topics.includes('business')) topics.unshift('business');
  if (channel.category === 'national' && topics.length === 0) topics.push('politics');
  return {
    id: channel.id,
    name: channel.name,
    network,
    region: channel.region,
    category: channel.category,
    topics: unique(topics).slice(0, 6),
    tokens: nameTokens(channel.name),
  };
}

function jaccard(a: string[], b: string[]): number {
  if (a.length === 0 || b.length === 0) return 0;
  const setB = new Set(b);
  let shared = 0;
  for (const token of a) if (setB.has(token)) shared += 1;
  if (shared === 0) return 0;
  return shared / (a.length + b.length - shared);
}

// Hindi-belt regions that share border/audience; used for news fallback when
// a state has only a handful of channels in the catalog.
const REGION_NEIGHBORS: Record<string, string[]> = {
  'UP / Uttarakhand': ['MP / Chhattisgarh', 'Delhi NCR / Haryana', 'Rajasthan', 'Bihar / Jharkhand', 'Haryana'],
  'Bihar / Jharkhand': ['UP / Uttarakhand', 'West Bengal', 'MP / Chhattisgarh'],
  'MP / Chhattisgarh': ['UP / Uttarakhand', 'Rajasthan', 'Bihar / Jharkhand'],
  Rajasthan: ['Delhi NCR / Haryana', 'Haryana', 'MP / Chhattisgarh', 'UP / Uttarakhand'],
  Haryana: ['Delhi NCR / Haryana', 'Rajasthan', 'UP / Uttarakhand', 'Punjab'],
  'Delhi NCR / Haryana': ['Haryana', 'UP / Uttarakhand', 'Rajasthan'],
  'West Bengal': ['Bihar / Jharkhand', 'UP / Uttarakhand'],
  'Himachal Pradesh': ['Haryana', 'Punjab', 'UP / Uttarakhand', 'Delhi NCR / Haryana'],
  Punjab: ['Haryana', 'Himachal Pradesh', 'Delhi NCR / Haryana'],
};

function isNeighborRegion(a: string, b: string): boolean {
  return Boolean(REGION_NEIGHBORS[a]?.includes(b) || REGION_NEIGHBORS[b]?.includes(a));
}

function regionAdjacency(a: string, b: string): number {
  if (isNeighborRegion(a, b)) return 0.12;
  return 0.08;
}

function sharedTopics(a: NewsTopic[], b: NewsTopic[]): NewsTopic[] {
  const setB = new Set(b);
  return a.filter((topic) => setB.has(topic));
}

export function liveChannelSimilarity(
  current: LiveChannelProfile,
  candidate: LiveChannelProfile,
): number {
  if (current.id === candidate.id) return 0;
  let score = 0;

  if (current.network && current.network === candidate.network) score += 0.34;

  if (current.region === candidate.region) {
    score += current.region === 'National' ? 0.22 : 0.32;
  } else if (current.region !== 'National' && candidate.region !== 'National') {
    // Sister Hindi-belt states are still closer than national channels.
    score += regionAdjacency(current.region, candidate.region);
  }

  if (current.category === candidate.category) {
    if (current.category === 'business') score += 0.24;
    else if (current.category === 'national') score += 0.18;
    else score += 0.12;
  }

  const topics = sharedTopics(current.topics, candidate.topics);
  score += Math.min(0.3, topics.length * 0.1);
  score += jaccard(current.tokens, candidate.tokens) * 0.18;

  return clamp01(Number(score.toFixed(4)));
}

export function describeLiveReason(
  current: LiveChannelProfile,
  candidate: LiveChannelProfile,
): string {
  const topics = sharedTopics(current.topics, candidate.topics);
  if (current.network && current.network === candidate.network) {
    return `Same network · ${current.network}`;
  }
  if (current.region !== 'National' && current.region === candidate.region) {
    return `${current.region} · Regional news`;
  }
  if (
    current.region !== 'National' &&
    candidate.region !== 'National' &&
    isNeighborRegion(current.region, candidate.region)
  ) {
    return `${candidate.region} · Neighbouring state news`;
  }
  if (current.category === 'business' && candidate.category === 'business') {
    return 'Hindi business news';
  }
  if (topics.length > 0) {
    return `Same topic · ${topicLabel(topics[0])}`;
  }
  if (current.region === 'National' && candidate.region === 'National') {
    return 'National Hindi news';
  }
  if (current.category === candidate.category) {
    return current.category === 'regional' ? 'Regional Hindi news' : 'Hindi news pick';
  }
  return `${candidate.region} · Hindi news`;
}

export type RelatedLiveChannelsOptions = {
  limit?: number;
  /** Current live stream title (adds breaking-news topics to the profile). */
  currentTitle?: string;
  /** Live stream titles keyed by channelId (or id) for candidate profiles. */
  candidateTitles?: Record<string, string>;
};

/** Static similarity ranking for news channels. Excludes the current channel. */
export function getRelatedLiveChannels(
  current: Pick<LiveChannel, 'id' | 'name' | 'region' | 'category'>,
  catalog: LiveChannel[],
  options: RelatedLiveChannelsOptions = {},
): LiveChannelSuggestion[] {
  const limit = Math.max(0, Math.min(options.limit ?? 8, 24));
  if (limit === 0) return [];
  const currentProfile = buildChannelProfile(current, options.currentTitle ?? '');
  const seen = new Set<string>([current.id]);
  const scored: LiveChannelSuggestion[] = [];

  for (const channel of catalog) {
    if (!channel || !channel.id || !channel.channelId) continue;
    if (seen.has(channel.id)) continue;
    if (channel.channelId === (current as LiveChannel).channelId) continue;
    seen.add(channel.id);
    const titleCandidates = options.candidateTitles ?? {};
    const liveTitle = titleCandidates[channel.channelId] ?? titleCandidates[channel.id] ?? '';
    const profile = buildChannelProfile(channel, liveTitle);
    const similarity = liveChannelSimilarity(currentProfile, profile);
    scored.push({
      ...channel,
      similarity,
      reason: describeLiveReason(currentProfile, profile),
    });
  }

  return scored
    .sort(
      (a, b) =>
        b.similarity - a.similarity ||
        Number(b.category === current.category) - Number(a.category === current.category) ||
        compareTopLivePriority(a.id, b.id) ||
        a.name.localeCompare(b.name),
    )
    .slice(0, limit);
}

// ---------------------------------------------------------------------------
// Movie affinity (news topic / region -> movie genres, tags, keywords)
// ---------------------------------------------------------------------------

type MovieAffinityRule = {
  id: string;
  weight: number;
  genres: string[];
  tags: string[];
  keywords: RegExp | null;
  reason: string;
};

const TOPIC_MOVIE_RULES: Record<NewsTopic, MovieAffinityRule> = {
  politics: {
    id: 'topic:politics',
    weight: 1,
    genres: ['drama', 'thriller', 'history'],
    tags: ['bollywood classics', 'cult classic'],
    keywords: /leader|minister|netaji|rajneeti|sarkar|corrupt|system|election|power|guru/i,
    reason: 'Political thrillers & dramas',
  },
  business: {
    id: 'topic:business',
    weight: 1.05,
    genres: ['drama', 'comedy'],
    tags: ['bollywood classics'],
    keywords: /scam|money|business|market|trade|loan|bank|master|guru|hera pheri|life set/i,
    reason: 'Money & ambition movies',
  },
  crime: {
    id: 'topic:crime',
    weight: 1.2,
    genres: ['crime', 'thriller', 'action', 'mystery'],
    tags: ['korean'],
    keywords: /police|murder|gangster|cop|mafia|heist|crime|thief|scam|jail|underworld/i,
    reason: 'Crime & thriller picks',
  },
  sports: {
    id: 'topic:sports',
    weight: 0.8,
    genres: ['action', 'drama', 'family'],
    tags: [],
    keywords: /sport|cricket|kabaddi|match|race|fight|boxer|wrestl|akhada|olymp/i,
    reason: 'High-energy picks for sports news',
  },
  entertainment: {
    id: 'topic:entertainment',
    weight: 1,
    genres: ['comedy', 'romance', 'drama'],
    tags: ['bollywood classics', 'cult classic'],
    keywords: /bollywood|cinema|film|hero|heroine|love|comedy/i,
    reason: 'Bollywood & entertainment picks',
  },
  weather: {
    id: 'topic:weather',
    weight: 1,
    genres: ['thriller', 'adventure', 'action', 'drama'],
    tags: ['disaster'],
    keywords: /disaster|flood|storm|monsoon|titanic|host|busan|fury|survival/i,
    reason: 'Disaster & survival thrillers',
  },
  war: {
    id: 'topic:war',
    weight: 1.1,
    genres: ['war', 'action', 'history', 'drama'],
    tags: ['war'],
    keywords: /war|army|soldier|border|attack|battle|missile|fauji|jawan/i,
    reason: 'War & action picks for defence news',
  },
  science: {
    id: 'topic:science',
    weight: 1,
    genres: ['sci-fi', 'mystery', 'thriller', 'fantasy'],
    tags: ['sci-fi'],
    keywords: /robot|space|future|science|alien|avengers|iron man|tech|ai\b/i,
    reason: 'Sci-Fi & tech thrillers',
  },
  health: {
    id: 'topic:health',
    weight: 0.75,
    genres: ['drama', 'family'],
    tags: ['bollywood classics'],
    keywords: /life|doctor|hospital|health|family|hope|sapna|udaan/i,
    reason: 'Human drama & family picks',
  },
  education: {
    id: 'topic:education',
    weight: 0.75,
    genres: ['drama', 'family'],
    tags: ['bollywood classics'],
    keywords: /school|college|exam|student|teacher|guru|life set|sapna|udaan/i,
    reason: 'Drama & inspiring picks',
  },
  religion: {
    id: 'topic:religion',
    weight: 1,
    genres: ['mythology', 'fantasy', 'family'],
    tags: ['mythology'],
    keywords: /ram|shiv|hanuman|durga|maa|dev|temple|kumbh|chaar sahibzaade|naagin|chamunda/i,
    reason: 'Mythology & fantasy picks',
  },
  world: {
    id: 'topic:world',
    weight: 0.95,
    genres: ['action', 'thriller', 'war', 'drama'],
    tags: ['hollywood'],
    keywords: /world|war|agent|spy|mission|attack|global|international/i,
    reason: 'Hollywood & global thrillers',
  },
  agriculture: {
    id: 'topic:agriculture',
    weight: 0.8,
    genres: ['drama', 'family'],
    tags: ['haryanvi'],
    keywords: /gaon|village|kisan|farmer|fasal|family|zameen|dhakad|desi/i,
    reason: 'Rural & family dramas',
  },
  infrastructure: {
    id: 'topic:infrastructure',
    weight: 0.8,
    genres: ['action', 'drama', 'thriller'],
    tags: ['bollywood classics'],
    keywords: /traffic|road|metro|train|power|city|development|system/i,
    reason: 'Action & drama picks',
  },
};

const HARYANVI_RULE: MovieAffinityRule = {
  id: 'region:haryanvi',
  weight: 1.15,
  genres: ['action', 'comedy'],
  tags: ['haryanvi'],
  keywords: /haryanv|desi|dhakad|chhora|chori|gaon|jugad/i,
  reason: 'Haryanvi local flavour',
};

// Regional flavour fallbacks: each Hindi-belt state gets a recognisable movie
// mood so the "More like this" rail differs by region instead of showing the
// same generic titles everywhere.
const REGION_MOVIE_RULES: Record<string, MovieAffinityRule> = {
  Rajasthan: {
    id: 'region:rajasthan',
    weight: 1.1,
    genres: ['history', 'war', 'adventure', 'drama'],
    tags: ['bollywood classics'],
    keywords: /royal|king|queen|maharana|pratap|rajput|desert|fort|warrior|history|rani|samrat|bajirao|padmaavat|throne/i,
    reason: 'Rajasthan · Royal & historical dramas',
  },
  'Bihar / Jharkhand': {
    id: 'region:bihar-jharkhand',
    weight: 1.1,
    genres: ['crime', 'action', 'drama', 'comedy'],
    tags: ['bollywood classics'],
    keywords: /power|system|leader|gangster|crime|police|village|family|kisan|court|jail|corrupt/i,
    reason: 'Bihar–Jharkhand · Power & family dramas',
  },
  'UP / Uttarakhand': {
    id: 'region:up-uttarakhand',
    weight: 1.08,
    genres: ['action', 'drama', 'family', 'comedy'],
    tags: ['bollywood classics'],
    keywords: /police|system|family|village|gaon|pahad|love|comedy|dhakad/i,
    reason: 'UP–Uttarakhand · Desi action & family dramas',
  },
  'MP / Chhattisgarh': {
    id: 'region:mp-chhattisgarh',
    weight: 1.08,
    genres: ['action', 'drama', 'family', 'thriller'],
    tags: ['bollywood classics'],
    keywords: /police|system|family|village|jungle|power|gaon|crime/i,
    reason: 'MP–Chhattisgarh · Action & family dramas',
  },
  'Delhi NCR / Haryana': {
    id: 'region:delhi-ncr',
    weight: 1.05,
    genres: ['crime', 'action', 'comedy', 'thriller'],
    tags: ['bollywood classics'],
    keywords: /delhi|crime|police|system|family|power|street|city/i,
    reason: 'Delhi NCR · Crime & action picks',
  },
  'Himachal Pradesh': {
    id: 'region:himachal',
    weight: 1.1,
    genres: ['family', 'drama', 'adventure', 'romance'],
    tags: ['bollywood classics'],
    keywords: /family|pahad|village|love|journey|school|mountain|snow/i,
    reason: 'Himachal · Family & mountain stories',
  },
  'West Bengal': {
    id: 'region:west-bengal',
    weight: 1.05,
    genres: ['drama', 'thriller', 'crime', 'action'],
    tags: ['bollywood classics'],
    keywords: /kolkata|bengal|drama|family|crime|political|city/i,
    reason: 'Bengal · Drama & thrillers',
  },
  Punjab: {
    id: 'region:punjab',
    weight: 1.05,
    genres: ['comedy', 'action', 'drama'],
    tags: [],
    keywords: /punjab|comedy|family|village|farm/i,
    reason: 'Punjab · Comedy & action',
  },
};

const REGIONAL_MASS_RULE: MovieAffinityRule = {
  id: 'region:regional',
  weight: 0.32,
  genres: ['action', 'comedy', 'drama'],
  tags: ['bollywood classics'],
  keywords: /hindi|dubbed/i,
  reason: 'Popular Hindi cinema',
};

const NATIONAL_MAINSTREAM_RULE: MovieAffinityRule = {
  id: 'category:national',
  weight: 0.3,
  genres: ['action', 'thriller', 'drama', 'comedy'],
  tags: ['bollywood classics'],
  keywords: /india|bharat|desh/i,
  reason: 'Prime-time Hindi cinema',
};

type MovieSignal = Pick<LiveRecMovie, 'title' | 'genre' | 'tags' | 'description'>;

function movieText(movie: MovieSignal): string {
  return `${movie.title ?? ''} ${movie.genre ?? ''} ${(movie.tags ?? []).join(' ')} ${
    movie.description ?? ''
  }`.toLowerCase();
}

function ruleMatchScore(movie: MovieSignal, rule: MovieAffinityRule): number {
  const genres = new Set(movieGenreTokens(movie));
  const tags = new Set(movieTagTokens(movie));
  let matched = 0;

  if (rule.genres.length > 0) {
    let hit = 0;
    for (const genre of rule.genres) if (genres.has(genre)) hit += 1;
    if (hit > 0) matched += 0.42 + 0.12 * (hit / rule.genres.length);
  }
  if (rule.tags.length > 0) {
    const hit = rule.tags.some((tag) => tags.has(tag));
    if (hit) matched += 0.38;
  }
  if (rule.keywords && rule.keywords.test(movieText(movie))) {
    matched += 0.32;
  }
  return Math.min(1, matched);
}

function affinityRulesForProfile(profile: LiveChannelProfile): MovieAffinityRule[] {
  const rules: MovieAffinityRule[] = [];
  for (const topic of profile.topics) rules.push(TOPIC_MOVIE_RULES[topic]);
  if (profile.region === 'Haryana' || profile.region === 'Delhi NCR / Haryana') {
    rules.push({
      ...HARYANVI_RULE,
      weight: profile.region === 'Haryana' ? 1.15 : 0.8,
    });
  }
  const regionRule = REGION_MOVIE_RULES[profile.region];
  if (regionRule) rules.push(regionRule);
  if (profile.category === 'regional') rules.push(REGIONAL_MASS_RULE);
  if (profile.category === 'national') rules.push(NATIONAL_MAINSTREAM_RULE);
  return rules;
}

function describeMovieReason(rule: MovieAffinityRule): string {
  return rule.reason;
}

export type LiveMovieSuggestion = RelatedMovie & { description?: string };

export type LiveMovieOptions = {
  limit?: number;
  /** Extra text/topics from the current live stream title. */
  currentTitle?: string;
};

/**
 * Static movie suggestions for a live news channel. Combines news-topic
 * affinity (crime -> crime thrillers, business -> money dramas, etc.) with
 * regional flavour (Haryana channels -> Haryanvi movies).
 */
export function getLiveMovieSuggestions(
  current: Pick<LiveChannel, 'id' | 'name' | 'region' | 'category'>,
  movies: LiveRecMovie[],
  options: LiveMovieOptions = {},
): LiveMovieSuggestion[] {
  const limit = Math.max(0, Math.min(options.limit ?? DEFAULT_LIVE_MOVIES_LIMIT, 16));
  if (limit === 0) return [];
  const profile = buildChannelProfile(current, options.currentTitle ?? '');
  const rules = affinityRulesForProfile(profile);
  const maxWeight = Math.max(1, ...rules.map((rule) => rule.weight));
  const seen = new Set<string>();
  const scored: Array<{ movie: LiveRecMovie; similarity: number; reason: string }> = [];

  for (const movie of movies) {
    if (!movie || !movie.id || !movie.title || seen.has(movie.id)) continue;
    seen.add(movie.id);
    let raw = 0;
    let topRule: MovieAffinityRule | null = null;
    let topContribution = 0;
    for (const rule of rules) {
      const match = ruleMatchScore(movie, rule);
      if (match <= 0) continue;
      const contribution = rule.weight * match;
      raw += contribution;
      if (contribution > topContribution) {
        topContribution = contribution;
        topRule = rule;
      }
    }
    // Small deterministic baseline so every movie has a non-zero score; this
    // keeps the rail full when a channel has no topical affinity yet.
    const similarity = clamp01(Number((raw / (maxWeight * 1.35) + 0.04).toFixed(4)));
    scored.push({
      movie,
      similarity,
      reason: topRule ? describeMovieReason(topRule) : 'Popular on TOTT',
    });
  }

  return scored
    .sort(
      (a, b) =>
        b.similarity - a.similarity ||
        Number(b.movie.year ?? 0) - Number(a.movie.year ?? 0) ||
        a.movie.title.localeCompare(b.movie.title),
    )
    .slice(0, limit)
    .map(({ movie, similarity, reason }) => ({
      id: movie.id,
      title: movie.title,
      year: movie.year,
      poster: movie.poster,
      tags: movie.tags ?? [],
      genre: movie.genre,
      youtubeId: movie.youtubeId,
      description: movie.description,
      similarity,
      reason,
    }));
}

/** Topics a movie can satisfy; used for contextual bandit action features. */
export function inferMovieTopics(movie: MovieSignal): NewsTopic[] {
  const topics: NewsTopic[] = [];
  for (const [topic, rule] of Object.entries(TOPIC_MOVIE_RULES) as Array<[NewsTopic, MovieAffinityRule]>) {
    if (ruleMatchScore(movie, rule) >= 0.38) topics.push(topic);
  }
  return topics.slice(0, 6);
}

// ---------------------------------------------------------------------------
// Mixed slate builder (server-safe, pure)
// ---------------------------------------------------------------------------

export function newsItemKey(channelId: string): string {
  return `news:${channelId}`;
}

export function movieItemKey(movieId: string): string {
  return `movie:${movieId}`;
}

export type BuildLiveRelatedOptions = {
  current: LiveChannel;
  catalog: LiveChannel[];
  movies: LiveRecMovie[];
  currentTitle?: string;
  candidateTitles?: Record<string, string>;
  newsLimit?: number;
  movieLimit?: number;
};

/** Interleave news and movie picks (2 news : 1 movie) while both remain. */
export function mixLiveRelated(news: LiveRelatedItem[], movies: LiveRelatedItem[]): LiveRelatedItem[] {
  const out: LiveRelatedItem[] = [];
  let ni = 0;
  let mi = 0;
  while (ni < news.length || mi < movies.length) {
    if (ni < news.length) out.push(news[ni++]);
    if (ni < news.length) out.push(news[ni++]);
    if (mi < movies.length) out.push(movies[mi++]);
  }
  return out;
}

export function buildLiveRelatedItems(options: BuildLiveRelatedOptions): LiveRelatedItem[] {
  const {
    current,
    catalog,
    movies,
    currentTitle = '',
    candidateTitles = {},
    newsLimit = DEFAULT_LIVE_NEWS_LIMIT,
    movieLimit = DEFAULT_LIVE_MOVIES_LIMIT,
  } = options;

  const news: LiveRelatedNewsItem[] = getRelatedLiveChannels(current, catalog, {
    limit: newsLimit,
    currentTitle,
    candidateTitles,
  }).map((channel) => ({
    kind: 'news',
    key: newsItemKey(channel.id),
    id: channel.id,
    channelId: channel.channelId,
    handle: channel.handle,
    title: channel.name,
    name: channel.name,
    region: channel.region,
    category: channel.category,
    accent: channel.accent,
    logo: channel.logo ?? null,
    similarity: channel.similarity,
    reason: channel.reason,
    live: false,
    thumbnail: null,
  }));

  const movieItems: LiveRelatedMovieItem[] = getLiveMovieSuggestions(current, movies, {
    limit: movieLimit,
    currentTitle,
  }).map((movie) => ({
    ...movie,
    kind: 'movie',
    key: movieItemKey(movie.id),
  }));

  return mixLiveRelated(news, movieItems as LiveRelatedItem[]);
}

// ---------------------------------------------------------------------------
// Live watch history -> taste profile
// ---------------------------------------------------------------------------

export function recordLiveHistory(
  history: LiveHistory,
  channel: Pick<LiveChannel, 'id' | 'name' | 'region' | 'category'>,
  at = Date.now(),
): LiveHistory {
  if (!channel?.id) return history;
  const profile = buildChannelProfile(channel);
  const prev = history[channel.id];
  const count = Math.min(50, (prev?.count ?? 0) + 1);
  const next: LiveHistory = {
    ...history,
    [channel.id]: {
      channelId: channel.id,
      name: channel.name,
      region: channel.region,
      category: channel.category,
      network: profile.network,
      topics: profile.topics,
      count,
      updatedAt: at,
    },
  };
  // Keep only the most recent entries so localStorage stays tiny.
  const entries = Object.entries(next);
  if (entries.length > LIVE_HISTORY_CAP) {
    entries.sort((a, b) => (b[1].updatedAt ?? 0) - (a[1].updatedAt ?? 0));
    return Object.fromEntries(entries.slice(0, LIVE_HISTORY_CAP));
  }
  return next;
}

export function liveHistoryTaste(history: LiveHistory): LiveTaste {
  const taste: LiveTaste = { regions: {}, categories: {}, networks: {}, topics: {} };
  if (!history || typeof history !== 'object') return taste;
  for (const entry of Object.values(history)) {
    if (!entry || typeof entry !== 'object') continue;
    const weight = Math.max(1, Math.min(20, Number(entry.count) || 1));
    if (entry.region) taste.regions[entry.region] = (taste.regions[entry.region] ?? 0) + weight;
    if (entry.category) taste.categories[entry.category] = (taste.categories[entry.category] ?? 0) + weight;
    if (entry.network) taste.networks[entry.network] = (taste.networks[entry.network] ?? 0) + weight;
    for (const topic of entry.topics ?? []) {
      taste.topics[topic] = (taste.topics[topic] ?? 0) + weight;
    }
  }
  return taste;
}

// ---------------------------------------------------------------------------
// Contextual bandit (simplebandit) for the mixed live slate
// ---------------------------------------------------------------------------

function newsBanditFeatures(item: LiveRelatedNewsItem): string[] {
  const profile = buildChannelProfile({
    id: item.id,
    name: item.name,
    region: item.region,
    category: item.category,
  });
  const features: string[] = ['kind:news', `region:${slugPart(item.region)}`, `category:${item.category}`];
  if (profile.network) features.push(`network:${slugPart(profile.network)}`);
  for (const topic of profile.topics) features.push(`topic:${topic}`);
  return unique(features);
}

function movieBanditFeatures(movie: LiveRecMovie): string[] {
  const features: string[] = ['kind:movie', ...movieRecFeatures(movie)];
  const tags = new Set(movieTagTokens(movie));
  if (tags.has('haryanvi')) features.push('flavor:haryanvi');
  for (const topic of inferMovieTopics(movie)) features.push(`topic:${topic}`);
  return unique(features).slice(0, 14);
}

function toActions(items: LiveRelatedItem[]): IAction[] {
  return items.map((item) => {
    const features: Record<string, number> = {};
    const names =
      item.kind === 'news'
        ? newsBanditFeatures(item)
        : movieBanditFeatures({
            id: item.id,
            title: item.title,
            year: item.year,
            genre: item.genre,
            tags: item.tags,
            description: item.description,
          });
    for (const feature of names) features[feature] = 1;
    return { actionId: item.key, features };
  });
}

export type LiveBanditContextInput = {
  current: Pick<LiveChannel, 'id' | 'name' | 'region' | 'category'>;
  currentTitle?: string;
  liveTaste?: LiveTaste;
  /** Movie watch-history taste tags (from IndexedDB tasteProfile). */
  movieHistoryTags?: Record<string, number>;
};

export function buildLiveBanditContext(input: LiveBanditContextInput): Record<string, number> {
  const context: Record<string, number> = {};
  const profile = buildChannelProfile(input.current, input.currentTitle ?? '');
  context[`region:${slugPart(profile.region)}`] = 0.9;
  context[`category:${profile.category}`] = 0.8;
  if (profile.network) context[`network:${slugPart(profile.network)}`] = 0.7;
  for (const topic of profile.topics.slice(0, 4)) context[`topic:${topic}`] = 0.85;
  if (profile.region === 'Haryana' || profile.region === 'Delhi NCR / Haryana') {
    context['flavor:haryanvi'] = profile.region === 'Haryana' ? 0.85 : 0.55;
  }

  const taste = input.liveTaste;
  if (taste) {
    const fold = (
      entries: Record<string, number>,
      prefix: string,
      prefixTransform?: (key: string) => string,
      cap = 3,
    ) => {
      const sorted = Object.entries(entries)
        .filter(([, value]) => Number.isFinite(value) && value > 0)
        .sort((a, b) => b[1] - a[1])
        .slice(0, cap);
      const maxValue = sorted[0]?.[1] ?? 0;
      if (maxValue <= 0) return;
      for (const [rawKey, weight] of sorted) {
        const key = prefixTransform ? prefixTransform(rawKey) : slugPart(rawKey);
        if (!key) continue;
        const feature = `${prefix}${key}`;
        if (context[feature] !== undefined) continue;
        context[feature] = Math.min(0.8, (weight / maxValue) * 0.7);
      }
    };
    fold(taste.regions, 'region:', slugPart, 2);
    fold(taste.categories, 'category:', slugPart, 2);
    fold(taste.networks, 'network:', slugPart, 2);
    fold(taste.topics, 'topic:', (key) => key, 3);
  }

  // Movie watch-history tags become movie action features (genre:/tag:) so
  // the bandit can learn which movie moods this news viewer opens.
  if (input.movieHistoryTags) {
    const sorted = Object.entries(input.movieHistoryTags)
      .filter(([, value]) => Number.isFinite(value) && value > 0)
      .sort((a, b) => b[1] - a[1])
      .slice(0, 4);
    const maxValue = sorted[0]?.[1] ?? 0;
    if (maxValue > 0) {
      for (const [tag, weight] of sorted) {
        const slug = slugPart(tag);
        if (!slug) continue;
        const feature = `tag:${slug}`;
        if (context[feature] !== undefined) continue;
        context[feature] = Math.min(0.6, (weight / maxValue) * 0.5);
      }
    }
  }

  const limited: Record<string, number> = {};
  for (const key of Object.keys(context).slice(0, MAX_BANDIT_CONTEXT)) {
    const value = context[key];
    if (Number.isFinite(value)) limited[key] = Math.min(1, Math.max(-1, value));
  }
  return limited;
}

function restoreBandit(
  actions: IAction[],
  banditState: string | null | undefined,
  temperature: number,
  slateSize: number,
): SimpleBandit {
  if (banditState) {
    try {
      const restored = SimpleBandit.fromJSON(banditState, actions);
      if (restored.actionsMap && Object.keys(restored.actionsMap).length > 0) return restored;
    } catch {
      // Corrupt/outdated state: start fresh.
    }
  }
  return new SimpleBandit({ actions, temperature, slateSize });
}

export type LiveRankOptions = {
  current: Pick<LiveChannel, 'id' | 'name' | 'region' | 'category'>;
  currentTitle?: string;
  items: LiveRelatedItem[];
  liveTaste?: LiveTaste;
  movieHistoryTags?: Record<string, number>;
  banditState?: string | null;
  temperature?: number;
  banditWeight?: number;
};

export type RankedLiveRelatedItem = LiveRelatedItem & {
  probability: number;
  score: number;
};

export type LiveRankResult = {
  items: RankedLiveRelatedItem[];
  banditState: string | null;
};

/** Re-rank the mixed live slate with simplebandit probabilities. */
export function rankLiveRelated({
  current,
  currentTitle,
  items,
  liveTaste,
  movieHistoryTags,
  banditState,
  temperature = 0.35,
  banditWeight = DEFAULT_BANDIT_WEIGHT,
}: LiveRankOptions): LiveRankResult {
  if (items.length === 0) return { items: [], banditState: banditState ?? null };

  const actions = toActions(items);
  const bandit = restoreBandit(actions, banditState, temperature, Math.min(5, items.length));
  const context = buildLiveBanditContext({ current, currentTitle, liveTaste, movieHistoryTags });
  const scored = bandit.getScoredActions(context, { include: items.map((item) => item.key) });
  const scoreMap = new Map(scored.map((entry) => [entry.actionId, entry]));
  const maxProbability = Math.max(0, ...scored.map((entry) => entry.probability));

  const ranked: RankedLiveRelatedItem[] = items
    .map((item) => {
      const entry = scoreMap.get(item.key);
      const probability = entry?.probability ?? 0;
      const normalized = maxProbability > 0 ? probability / maxProbability : 0;
      const similarity = clamp01(item.similarity);
      const score = similarity * (1 - banditWeight) + normalized * banditWeight;
      return { ...item, probability, score: Number(score.toFixed(6)) };
    })
    .sort(
      (a, b) =>
        (b.score ?? 0) - (a.score ?? 0) ||
        (b.probability ?? 0) - (a.probability ?? 0) ||
        b.similarity - a.similarity ||
        a.title.localeCompare(b.title),
    );

  // Keep the rail "news + movies" instead of letting strong movie affinity
  // push every news channel below the fold: rank each kind by its combined
  // score, then interleave 2 news : 1 movie.
  const newsRanked = ranked.filter((item) => item.kind === 'news');
  const movieRanked = ranked.filter((item) => item.kind === 'movie');
  const mixed: RankedLiveRelatedItem[] = [];
  let ni = 0;
  let mi = 0;
  while (ni < newsRanked.length || mi < movieRanked.length) {
    if (ni < newsRanked.length) mixed.push(newsRanked[ni++]);
    if (ni < newsRanked.length) mixed.push(newsRanked[ni++]);
    if (mi < movieRanked.length) mixed.push(movieRanked[mi++]);
  }

  return { items: mixed, banditState: bandit.toJSON() };
}

export type LiveFeedbackOptions = LiveRankOptions & {
  actionId: string;
  accepted: boolean;
};

/** Train the contextual bandit on a click/reject and return the new state JSON. */
export async function recordLiveFeedback({
  current,
  currentTitle,
  items,
  liveTaste,
  movieHistoryTags,
  banditState,
  actionId,
  accepted,
  temperature = 0.35,
}: LiveFeedbackOptions): Promise<string | null> {
  if (!items.some((item) => item.key === actionId)) return banditState ?? null;
  const actions = toActions(items);
  const bandit = restoreBandit(actions, banditState, temperature, Math.min(5, items.length));
  const context = buildLiveBanditContext({ current, currentTitle, liveTaste, movieHistoryTags });
  const scored = bandit.getScoredActions(context, { include: [actionId] })[0];
  if (!scored) return banditState ?? null;

  const recommendation: IRecommendation = {
    recommendationId: `live-${Date.now().toString(36)}`,
    context,
    actionId,
    score: scored.score,
    probability: scored.probability,
  };
  try {
    if (accepted) await bandit.accept(recommendation);
    else await bandit.feedback(recommendation, 'click', 0, actionId);
    return bandit.toJSON();
  } catch {
    return banditState ?? null;
  }
}
