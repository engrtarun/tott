// Pure validation and diff helpers for admin proposals.
//
// No runtime imports: node:test loads this module directly. Every validator
// returns a clean, allowlisted object or throws an Error with an admin-safe
// message. Unknown fields are rejected instead of silently dropped so the
// model gets a straight answer.

export const QUALITY_BADGES = ["4K", "DV", "HDR", "1080p", "720p", "CAM"] as const;
// Keep in sync with HOME_SECTIONS in lib/home-sections.ts.
export const HOME_SECTION_IDS = [
  "christmas",
  "hollywood",
  "news-that-matters",
  "apna-haryana",
  "bold-animated-movies",
  "bollywood-classics",
  "korean",
  "next-on-tott",
  "latest",
] as const;
export const ACTIVE_PROVIDERS = ["auto", "gemini", "grok", "groq"] as const;

const MOVIE_PATCH_KEYS = new Set([
  "title",
  "year",
  "description",
  "tags",
  "qualityBadges",
  "trailerUrl",
  "watchUrl",
  "thumbnailUrl",
  "thumbnailType",
]);

const SETTINGS_PATCH_KEYS = new Set([
  "sectionOrder",
  "promptTemplates",
  "autoRefresh",
  "activeProvider",
]);

function isRecord(value: unknown): value is Record<string, unknown> {
  return Boolean(value) && typeof value === "object" && !Array.isArray(value);
}

function cleanString(value: unknown, field: string, max: number, allowEmpty = true): string {
  if (typeof value !== "string") throw new Error(`${field} must be a string`);
  const trimmed = value.trim();
  if (!allowEmpty && !trimmed) throw new Error(`${field} cannot be empty`);
  if (trimmed.length > max) throw new Error(`${field} is longer than ${max} characters`);
  return trimmed;
}

function cleanHttpUrl(value: unknown, field: string): string {
  const text = cleanString(value, field, 600);
  if (!text) return "";
  let url: URL;
  try {
    url = new URL(text);
  } catch {
    throw new Error(`${field} must be a valid URL`);
  }
  if (url.protocol !== "https:" && url.protocol !== "http:") {
    throw new Error(`${field} must be an http(s) URL`);
  }
  return text;
}

export function validateMoviePatch(raw: unknown): Record<string, unknown> {
  if (!isRecord(raw)) throw new Error("patch must be an object");
  const keys = Object.keys(raw);
  if (keys.length === 0) throw new Error("patch cannot be empty");
  for (const key of keys) {
    if (!MOVIE_PATCH_KEYS.has(key)) throw new Error(`Field "${key}" cannot be changed from chat`);
  }
  const out: Record<string, unknown> = {};

  if ("title" in raw) out.title = cleanString(raw.title, "title", 200, false);
  if ("year" in raw) {
    const year = typeof raw.year === "number" ? String(raw.year) : cleanString(raw.year, "year", 10);
    if (year && !/^\d{4}$/.test(year) && !/^(19|20)\d{2}(-(19|20)\d{2})?$/.test(year)) {
      throw new Error("year must be a 4-digit year or range (e.g. 2024 or 2020-2024)");
    }
    out.year = year;
  }
  if ("description" in raw) out.description = cleanString(raw.description, "description", 4000);
  if ("tags" in raw) {
    if (!Array.isArray(raw.tags)) throw new Error("tags must be an array of strings");
    const tags = raw.tags
      .filter((entry): entry is string => typeof entry === "string")
      .map((entry) => entry.trim())
      .filter(Boolean);
    // A non-string entry should fail loudly rather than vanish.
    if (tags.length !== raw.tags.length) throw new Error("tags must contain only strings");
    if (tags.length > 20) throw new Error("tags can have at most 20 entries");
    if (tags.some((tag) => tag.length > 40)) throw new Error("each tag must be at most 40 characters");
    out.tags = [...new Set(tags)];
  }
  if ("qualityBadges" in raw) {
    if (!Array.isArray(raw.qualityBadges)) throw new Error("qualityBadges must be an array");
    const badges = raw.qualityBadges.map((entry) => {
      if (typeof entry !== "string") throw new Error("qualityBadges must contain strings");
      const upper = entry.trim().toUpperCase();
      if (!(QUALITY_BADGES as readonly string[]).includes(upper)) {
        throw new Error(`Unknown badge "${entry}" (allowed: ${QUALITY_BADGES.join(", ")})`);
      }
      return upper;
    });
    if (badges.length > 8) throw new Error("qualityBadges can have at most 8 entries");
    out.qualityBadges = [...new Set(badges)];
  }
  if ("trailerUrl" in raw) out.trailerUrl = cleanHttpUrl(raw.trailerUrl, "trailerUrl");
  if ("watchUrl" in raw) out.watchUrl = cleanHttpUrl(raw.watchUrl, "watchUrl");
  if ("thumbnailUrl" in raw) out.thumbnailUrl = cleanHttpUrl(raw.thumbnailUrl, "thumbnailUrl");
  if ("thumbnailType" in raw) {
    if (raw.thumbnailType !== "link" && raw.thumbnailType !== "upload") {
      throw new Error('thumbnailType must be "link" or "upload"');
    }
    out.thumbnailType = raw.thumbnailType;
  }
  return out;
}

export function validateSettingsPatch(raw: unknown): Record<string, unknown> {
  if (!isRecord(raw)) throw new Error("patch must be an object");
  const keys = Object.keys(raw);
  if (keys.length === 0) throw new Error("patch cannot be empty");
  for (const key of keys) {
    if (!SETTINGS_PATCH_KEYS.has(key)) {
      throw new Error(`Setting "${key}" cannot be changed from chat (API keys must stay in the admin form)`);
    }
  }
  const out: Record<string, unknown> = {};

  if ("sectionOrder" in raw) {
    if (!Array.isArray(raw.sectionOrder)) throw new Error("sectionOrder must be an array");
    const order: string[] = [];
    for (const entry of raw.sectionOrder) {
      if (typeof entry !== "string" || !(HOME_SECTION_IDS as readonly string[]).includes(entry)) {
        throw new Error(`Unknown homepage section "${String(entry)}"`);
      }
      if (!order.includes(entry)) order.push(entry);
    }
    // Missing sections are appended so a partial reorder cannot hide a rail.
    for (const id of HOME_SECTION_IDS) {
      if (!order.includes(id)) order.push(id);
    }
    out.sectionOrder = order;
  }
  if ("promptTemplates" in raw) {
    if (!isRecord(raw.promptTemplates)) throw new Error("promptTemplates must be an object");
    const templates: Record<string, string> = {};
    for (const [style, value] of Object.entries(raw.promptTemplates)) {
      if (style !== "clean" && style !== "preserve" && style !== "standard") {
        throw new Error(`Unknown prompt template style "${style}"`);
      }
      if (typeof value !== "string") throw new Error(`promptTemplates.${style} must be a string`);
      if (value.length > 4000) throw new Error(`promptTemplates.${style} is longer than 4000 characters`);
      templates[style] = value;
    }
    out.promptTemplates = templates;
  }
  if ("autoRefresh" in raw) {
    if (typeof raw.autoRefresh !== "boolean") throw new Error("autoRefresh must be a boolean");
    out.autoRefresh = raw.autoRefresh;
  }
  if ("activeProvider" in raw) {
    if (
      typeof raw.activeProvider !== "string" ||
      !(ACTIVE_PROVIDERS as readonly string[]).includes(raw.activeProvider)
    ) {
      throw new Error(`activeProvider must be one of: ${ACTIVE_PROVIDERS.join(", ")}`);
    }
    out.activeProvider = raw.activeProvider;
  }
  return out;
}

export function validateHealthAction(raw: unknown): "keep" | "hide" | "revert" {
  if (raw !== "keep" && raw !== "hide" && raw !== "revert") {
    throw new Error('action must be "keep", "hide" or "revert"');
  }
  return raw;
}

const CODE_PATH_RE = /^(app|components|lib|scripts|tests|docs)\/[A-Za-z0-9_./[\]()-]+$/;

export function validateCodeChangePath(path: unknown): string {
  if (typeof path !== "string") throw new Error("path must be a string");
  const clean = path.trim().replace(/^\/+/, "");
  if (!clean || clean.length > 200) throw new Error("Invalid file path");
  if (clean.includes("..") || clean.includes("\\") || clean.includes("\0")) {
    throw new Error("Path traversal is not allowed");
  }
  if (!CODE_PATH_RE.test(clean)) {
    throw new Error("Only source files under app/, components/, lib/, scripts/, tests/ or docs/ can be proposed");
  }
  if (/(^|\/)(\.env|\.git|node_modules)(\/|$)/i.test(clean) || /secret|credential/i.test(clean)) {
    throw new Error("That path is not editable from chat");
  }
  return clean;
}

export function validateNewContent(raw: unknown): string {
  if (typeof raw !== "string") throw new Error("newContent must be a string");
  if (raw.length > 200_000) throw new Error("newContent is larger than 200,000 characters");
  return raw;
}

type DiffOp = { kind: " " | "-" | "+"; line: string; oldNo?: number; newNo?: number };

/**
 * Compact unified diff using an LCS line table. Large files fall back to a
 * simple remove-all/add-all diff so a proposal can never stall the turn.
 */
export function unifiedDiff(oldText: string, newText: string, path: string, maxLines = 240): string {
  if (oldText === newText) return "(no changes)";
  const oldLines = oldText.split(/\r?\n/);
  const newLines = newText.split(/\r?\n/);
  let ops: DiffOp[];

  if (oldLines.length * newLines.length > 1_500_000) {
    ops = [
      ...oldLines.map((line, index) => ({ kind: "-" as const, line, oldNo: index + 1 })),
      ...newLines.map((line, index) => ({ kind: "+" as const, line, newNo: index + 1 })),
    ];
  } else {
    const n = oldLines.length;
    const m = newLines.length;
    const table: Uint32Array[] = Array.from({ length: n + 1 }, () => new Uint32Array(m + 1));
    for (let i = n - 1; i >= 0; i -= 1) {
      for (let j = m - 1; j >= 0; j -= 1) {
        table[i][j] =
          oldLines[i] === newLines[j]
            ? table[i + 1][j + 1] + 1
            : Math.max(table[i + 1][j], table[i][j + 1]);
      }
    }
    ops = [];
    let i = 0;
    let j = 0;
    while (i < n && j < m) {
      if (oldLines[i] === newLines[j]) {
        ops.push({ kind: " ", line: oldLines[i], oldNo: i + 1, newNo: j + 1 });
        i += 1;
        j += 1;
      } else if (table[i + 1][j] >= table[i][j + 1]) {
        ops.push({ kind: "-", line: oldLines[i], oldNo: i + 1 });
        i += 1;
      } else {
        ops.push({ kind: "+", line: newLines[j], newNo: j + 1 });
        j += 1;
      }
    }
    while (i < n) {
      ops.push({ kind: "-", line: oldLines[i], oldNo: i + 1 });
      i += 1;
    }
    while (j < m) {
      ops.push({ kind: "+", line: newLines[j], newNo: j + 1 });
      j += 1;
    }
  }

  // Trim to hunks with 2 lines of context around every change.
  const keep = new Array<boolean>(ops.length).fill(false);
  ops.forEach((op, index) => {
    if (op.kind === " ") return;
    for (let k = Math.max(0, index - 2); k <= Math.min(ops.length - 1, index + 2); k += 1) {
      keep[k] = true;
    }
  });
  const picked: DiffOp[] = [];
  let skipped = false;
  ops.forEach((op, index) => {
    if (keep[index]) {
      if (skipped && picked.length > 0) picked.push({ kind: " ", line: "…" });
      skipped = false;
      picked.push(op);
    } else {
      skipped = true;
    }
  });

  const lines = [`--- a/${path}`, `+++ b/${path}`];
  for (const op of picked.slice(0, maxLines)) {
    lines.push(op.kind === " " && op.line === "…" ? "…" : `${op.kind}${op.line}`);
  }
  if (picked.length > maxLines) lines.push(`… (${picked.length - maxLines} more diff lines)`);
  return lines.join("\n");
}
