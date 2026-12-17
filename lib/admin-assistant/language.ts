// Pure helpers for language mirroring and IST calendar context.
//
// No I/O and no runtime imports, so `node --test` can load this module
// directly (see language tests). Used by the system prompt, the turn
// orchestrator and the `list_upcoming` tool.

export type AssistantLanguage = "hinglish" | "hindi" | "english";

const DEVANAGARI_RE = /[\u0900-\u097F]/;

// Whole-word Roman-script Hindi markers. Kept unambiguous (no "to", "me",
// "do", "is", "in", "the", short particles) so ordinary English admin prompts
// like "show the health of the movies" are not misread as Hinglish.
const HINGLISH_MARKERS = new Set([
  "kya",
  "kyaa",
  "kaun",
  "kaunse",
  "kaunsi",
  "kaunsa",
  "kon",
  "konsi",
  "konsa",
  "konse",
  "kal",
  "aaj",
  "parso",
  "parson",
  "abhi",
  "kab",
  "kahan",
  "kahaan",
  "kaise",
  "kaisa",
  "kaisi",
  "kitna",
  "kitne",
  "kitni",
  "kyun",
  "kyu",
  "kyon",
  "hai",
  "hain",
  "ho",
  "hoon",
  "hu",
  "hun",
  "tha",
  "thi",
  "hoga",
  "hogi",
  "honge",
  "nahi",
  "nahin",
  "batao",
  "bataao",
  "bata",
  "bataiye",
  "bataye",
  "dikhao",
  "dikha",
  "dikhaiye",
  "dikhaye",
  "karo",
  "karna",
  "kardo",
  "karvao",
  "kijiye",
  "chahiye",
  "chaiye",
  "aane",
  "aayega",
  "aayegi",
  "aayenge",
  "aana",
  "wali",
  "wale",
  "wala",
  "walon",
  "samjhao",
  "samjao",
  "samjha",
  "samjhaiye",
  "mein",
  "hum",
  "humko",
  "mujhe",
  "muje",
  "tum",
  "tumhe",
  "aap",
  "aapko",
  "bhai",
  "yaar",
  "yarr",
  "accha",
  "acha",
  "theek",
  "thik",
  "sahi",
  "galat",
  "kuch",
  "sab",
  "sabhi",
  "sirf",
  "matlab",
  "kaam",
  "gaya",
  "gayi",
  "gaye",
  "raha",
  "rahi",
  "rahe",
  "hua",
  "hui",
  "hue",
  "lagta",
  "lagti",
  "lagte",
  "laga",
  "lagi",
  "lage",
  "dena",
  "dedo",
  "lena",
  "lelo",
  "chalega",
  "chalega",
  "batana",
  "dikhana",
]);

/** Detect the language the admin wrote in (Hinglish, Hindi or English). */
export function detectUserLanguage(text: string): AssistantLanguage {
  if (DEVANAGARI_RE.test(text)) return "hindi";
  const words = text.toLowerCase().match(/[a-z]+/g) ?? [];
  for (const word of words) {
    if (HINGLISH_MARKERS.has(word)) return "hinglish";
  }
  return "english";
}

/** Strict per-turn language instruction appended to the system prompt. */
export function languageInstruction(language: AssistantLanguage): string {
  switch (language) {
    case "hinglish":
      return 'Detected admin language: HINGLISH (Hindi in Latin script). Reply in natural Hinglish - Hindi phrasing in Latin script with English technical terms (paths, tools, commands, field names) kept as-is. Never reply in English-only or Devanagari.';
    case "hindi":
      return "Detected admin language: HINDI (Devanagari). Reply in Hindi (Devanagari) and keep code, paths, tool names, commands and ids in original Latin script. Never reply in English.";
    default:
      return "Detected admin language: ENGLISH. Reply in concise English.";
  }
}

/** Shared IST offset (India has no DST). Mirrors lib/upcoming-schedule.ts. */
export const IST_OFFSET_MS = 330 * 60 * 1000;
const IST_DAY_MS = 24 * 60 * 60 * 1000;
const WEEKDAYS = ["Sunday", "Monday", "Tuesday", "Wednesday", "Thursday", "Friday", "Saturday"];
const MONTHS = [
  "Jan",
  "Feb",
  "Mar",
  "Apr",
  "May",
  "Jun",
  "Jul",
  "Aug",
  "Sep",
  "Oct",
  "Nov",
  "Dec",
];

type IstParts = {
  year: number;
  month: number;
  day: number;
  hour: number;
  minute: number;
  weekday: string;
};

function istPartsOf(ms: number): IstParts {
  const date = new Date(ms + IST_OFFSET_MS);
  return {
    year: date.getUTCFullYear(),
    month: date.getUTCMonth() + 1,
    day: date.getUTCDate(),
    hour: date.getUTCHours(),
    minute: date.getUTCMinutes(),
    weekday: WEEKDAYS[date.getUTCDay()],
  };
}

function pad2(value: number): string {
  return String(value).padStart(2, "0");
}

/** YYYY-MM-DD calendar date in IST for an instant. */
export function istDateOf(value: Date | number | string): string {
  const ms = toMs(value);
  const parts = istPartsOf(ms);
  return `${parts.year}-${pad2(parts.month)}-${pad2(parts.day)}`;
}

function toMs(value: Date | number | string): number {
  const ms = value instanceof Date ? value.getTime() : typeof value === "number" ? value : Date.parse(value);
  return Number.isFinite(ms) ? ms : 0;
}

/** Shift an instant by whole IST calendar days and return its IST date. */
export function shiftIstDate(value: Date | number | string, days: number): string {
  return istDateOf(toMs(value) + days * IST_DAY_MS);
}

function weekdayOfIstDate(dateIst: string): string {
  const ms = Date.parse(`${dateIst}T00:00:00.000Z`);
  return Number.isFinite(ms) ? WEEKDAYS[new Date(ms).getUTCDay()] : "";
}

/** Human IST timestamp, e.g. "Fri, 18 Dec 2026, 08:00 am IST". */
export function formatIstDateTime(value: Date | number | string): string {
  const ms = toMs(value);
  const parts = istPartsOf(ms);
  const hour12 = parts.hour % 12 === 0 ? 12 : parts.hour % 12;
  const suffix = parts.hour < 12 ? "am" : "pm";
  return `${parts.weekday.slice(0, 3)}, ${parts.day} ${MONTHS[parts.month - 1]} ${parts.year}, ${hour12}:${pad2(parts.minute)} ${suffix} IST`;
}

/** Compact current-time block for the system prompt (IST + tomorrow's date). */
export function buildTimeContext(now: Date = new Date()): string {
  const today = istDateOf(now);
  const tomorrow = shiftIstDate(now, 1);
  const dayAfter = shiftIstDate(now, 2);
  return [
    `Current time: ${formatIstDateTime(now)} (${now.toISOString()}).`,
    `IST calendar: today = ${today} (${weekdayOfIstDate(today)}), tomorrow = ${tomorrow} (${weekdayOfIstDate(tomorrow)}), day after = ${dayAfter} (${weekdayOfIstDate(dayAfter)}).`,
    `"kal" / "tomorrow" means ${tomorrow} IST; "aaj" / "today" means ${today} IST.`,
  ].join(" ");
}

export type IstDayWindow = {
  /** Canonical label, e.g. "tomorrow". */
  label: string;
  /** IST calendar date YYYY-MM-DD. */
  dateIst: string;
  /** Inclusive UTC epoch ms of 00:00 IST on that date. */
  startMs: number;
  /** Exclusive UTC epoch ms of the next 00:00 IST. */
  endMs: number;
};

export type IstDayResolution = {
  window: IstDayWindow | null;
  error?: string;
};

function windowForDate(label: string, dateIst: string): IstDayWindow {
  const [year, month, day] = dateIst.split("-").map(Number);
  const startMs = Date.UTC(year, month - 1, day, 0, 0, 0, 0) - IST_OFFSET_MS;
  return { label, dateIst, startMs, endMs: startMs + IST_DAY_MS };
}

function normalizeIstDate(value: string): string | null {
  const match = /^(\d{4})-(\d{2})-(\d{2})$/.exec(value);
  if (!match) return null;
  const year = Number(match[1]);
  const month = Number(match[2]);
  const day = Number(match[3]);
  const probe = new Date(Date.UTC(year, month - 1, day));
  if (
    probe.getUTCFullYear() !== year ||
    probe.getUTCMonth() !== month - 1 ||
    probe.getUTCDate() !== day
  ) {
    return null;
  }
  return `${match[1]}-${match[2]}-${match[3]}`;
}

/**
 * Resolve a `day` tool arg into an IST calendar window.
 * Accepts today/aaj, tomorrow/kal, day_after/parso, yesterday or YYYY-MM-DD.
 * Blank / all / upcoming / any returns `{ window: null }`.
 */
export function resolveIstDay(day: string | undefined, now: Date = new Date()): IstDayResolution {
  const raw = (day ?? "").trim().toLowerCase();
  if (!raw || ["all", "any", "upcoming", "queue"].includes(raw)) return { window: null };
  if (raw === "today" || raw === "aaj") {
    const dateIst = istDateOf(now);
    return { window: windowForDate("today", dateIst) };
  }
  if (raw === "tomorrow" || raw === "kal") {
    const dateIst = shiftIstDate(now, 1);
    return { window: windowForDate("tomorrow", dateIst) };
  }
  if (raw === "day_after" || raw === "day-after" || raw === "dayafter" || raw === "parso") {
    const dateIst = shiftIstDate(now, 2);
    return { window: windowForDate("day_after", dateIst) };
  }
  if (raw === "yesterday" || raw === "beetakal") {
    const dateIst = shiftIstDate(now, -1);
    return { window: windowForDate("yesterday", dateIst) };
  }
  const iso = normalizeIstDate(raw);
  if (!iso) {
    return {
      window: null,
      error: `Invalid day "${day}". Use today, tomorrow, day_after, yesterday, all or an IST date YYYY-MM-DD.`,
    };
  }
  return { window: windowForDate(iso, iso) };
}
